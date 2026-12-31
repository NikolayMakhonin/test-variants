import {
  type IClock,
  type IClockTime,
  isPromiseLike,
  type Obj,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { RunLogger } from '../log/RunLogger'
import type {
  ArgsWithSeed,
  TestIterations,
  TestVariantsRunOptions,
  TestVariantsTest,
  TestVariantsTestOptions,
  TestVariantsTestResult,
} from '../types'
import { callWithErrorLog } from './callWithErrorLog'
import { callWithTimeout, createTimeoutError } from './callWithTimeout'
import type { RunState } from './createRunState'

/**
 * Runs one test with its callbacks, and gives its iterations. Throws the error of a failed test after its report. The
 * result is null if the test or a callback around it fails after an abort of the run, or if the abort keeps the test from
 * starting
 */
export type CallTest<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  /** How many tests have started before this one */
  tests: number,
) => PromiseOrValue<TestIterations | null>

type CallTestOptions<Args extends Obj> = Pick<
  TestVariantsRunOptions<Args>,
  'onStart' | 'onEnd' | 'onError' | 'timeout' | 'pauseDebuggerOnError'
> & {
  /** The second argument of the test. With a timeout, each test gets a signal of its own, which also aborts with this one */
  testOptions: TestVariantsTestOptions
  runLogger: Pick<RunLogger, 'logTestError' | 'logError' | 'logDebug'>
  clockInternal: IClock
  state: RunState
}

/** In milliseconds. A `debugger` statement that takes longer has stopped in a debugger */
const DEBUG_PAUSE_MIN = 50
const DEBUG_REPEATS_MAX = 5

/**
 * Stops at a `debugger` statement if a debugger is attached. Returns whether the user has stayed there, which they do to
 * step through the code
 */
function pauseInDebugger(clockTime: IClockTime): boolean {
  const timeStart = clockTime.value()
  // eslint-disable-next-line no-debugger -- The user debugs a failed test from here
  debugger
  return clockTime.value() - timeStart > DEBUG_PAUSE_MIN
}

function normalizeTestResult(
  value: TestVariantsTestResult,
  isAsync: boolean,
): TestIterations {
  if (typeof value === 'number') {
    return { iterationsAsync: 0, iterationsSync: value }
  }
  if (isTestIterations(value)) {
    return value
  }
  return isAsync
    ? { iterationsAsync: 1, iterationsSync: 0 }
    : { iterationsAsync: 0, iterationsSync: 1 }
}

/** Whether both counts are there. A test can return an object of any other form too, if its result has the type any */
function isTestIterations(value: unknown): value is TestIterations {
  const iterations = value as null | undefined | Partial<TestIterations>
  return (
    typeof iterations?.iterationsAsync === 'number' &&
    typeof iterations.iterationsSync === 'number'
  )
}

/** Creates the function that runs each test of a run */
// eslint-disable-next-line max-lines-per-function -- The functions inside share the test and the options of the run. As the methods of a class, they took up to 21% more time
export function createCallTest<Args extends Obj>(
  test: TestVariantsTest<Args>,
  options: CallTestOptions<Args>,
): CallTest<Args> {
  const { onStart, onEnd, onError, testOptions, runLogger, state } = options
  const { abortSignal } = testOptions
  const pauseDebuggerOnError = options.pauseDebuggerOnError ?? true
  const clockTime = options.clockInternal.time

  /** Call at the end of a test. Returns how long it has taken */
  function recordTestEnd(timeStart: number): number {
    const time = clockTime.value()
    const duration = time - timeStart
    state.timeLastTest = time
    // With Math.max, so with a write for each test, a run of empty tests took 4 to 18% more time
    if (duration > state.maxTestDuration) {
      state.maxTestDuration = duration
    }
    return duration
  }

  /**
   * Runs the test with its callbacks. If it fails, its error is reported and thrown. But if it fails after an abort of the
   * run, or as a repeat in the debugger, the result is null
   */
  function callTest(
    args: ArgsWithSeed<Args>,
    tests: number,
    isRepeat?: null | boolean,
  ): PromiseOrValue<TestIterations | null> {
    const promiseOrInterrupted =
      onStart &&
      callWithErrorLog(
        'onStart',
        onStart,
        { args, tests },
        abortSignal,
        runLogger,
      )
    if (isPromiseLike(promiseOrInterrupted)) {
      return promiseOrInterrupted.then(isInterrupted =>
        isInterrupted ? null : callTestAfterStart(args, tests, isRepeat),
      )
    }
    return promiseOrInterrupted
      ? null
      : callTestAfterStart(args, tests, isRepeat)
  }

  /** The part of callTest after onStart */
  // eslint-disable-next-line max-lines-per-function -- Its two ends, onTestSuccess and onTestFail, share the start and the timeout of the test
  function callTestAfterStart(
    args: ArgsWithSeed<Args>,
    tests: number,
    isRepeat: null | undefined | boolean,
  ): PromiseOrValue<TestIterations | null> {
    // The run can have been aborted while onStart lasted. The test then ends like one that the abort has interrupted, so that
    // onEnd can close what onStart has opened
    if (abortSignal.aborted) {
      return endFailedTest(abortSignal.reason, args, tests, isRepeat)
    }

    const timeStart = clockTime.value()
    // Not only at the end, because a parallel run can start many tests before any of them ends
    state.timeLastTest = timeStart
    let timeout: null | undefined | number

    function onTestSuccess(
      value: TestVariantsTestResult,
      isAsync: boolean,
    ): PromiseOrValue<TestIterations | null> {
      const duration = recordTestEnd(timeStart)
      // No timer can interrupt a test while it blocks the thread, so it can end by itself after its timeout
      if (timeout && duration > timeout) {
        return onTestFail(createTimeoutError(timeout))
      }

      const result = normalizeTestResult(value, isAsync)
      const promiseOrInterrupted =
        onEnd &&
        callWithErrorLog(
          'onEnd',
          onEnd,
          { args, tests, result },
          abortSignal,
          runLogger,
        )
      if (isPromiseLike(promiseOrInterrupted)) {
        return promiseOrInterrupted.then(isInterrupted =>
          isInterrupted ? null : result,
        )
      }
      return promiseOrInterrupted ? null : result
    }

    function onTestFail(error: unknown): Promise<null> {
      recordTestEnd(timeStart)
      return endFailedTest(error, args, tests, isRepeat)
    }

    let promiseOrValue: PromiseLikeOrValue<TestVariantsTestResult>
    try {
      timeout =
        typeof options.timeout === 'function'
          ? options.timeout(args)
          : options.timeout
      if (isRepeat) {
        // The time goes on while the user stays at a breakpoint of the test, so a timeout would abort the test there. The
        // function options.timeout is called all the same, because the variant can have failed by its error
        timeout = null
      }
      promiseOrValue = timeout
        ? callWithTimeout(
            abortSignalOfTest =>
              test(args, { ...testOptions, abortSignal: abortSignalOfTest }),
            abortSignal,
            timeout,
            timeStart,
            options,
          )
        : test(args, testOptions)
    } catch (error) {
      return onTestFail(error)
    }

    return isPromiseLike(promiseOrValue)
      ? promiseLikeToPromise(promiseOrValue).then(
          value => onTestSuccess(value, true),
          onTestFail,
        )
      : onTestSuccess(promiseOrValue, false)
  }

  /**
   * Calls onEnd for a test that has failed, or that an abort of the run has kept from running, and gives null. But if the
   * error counts as one of the variant, it is also logged before, and given to onError after. Then the user can debug the
   * variant, and at last the error is thrown
   */
  async function endFailedTest(
    error: unknown,
    args: ArgsWithSeed<Args>,
    tests: number,
    isRepeat: null | undefined | boolean,
  ): Promise<null> {
    // An abort of the run, by the user or by the error of another variant, makes the running tests fail too. Such an error
    // tells nothing about its own variant. An abort that comes later, while onEnd lasts, is not the reason of the error
    const isReported = !isRepeat && !abortSignal.aborted
    if (isReported) {
      state.firstFailedTestIndex ??= tests
      state.failedTests.add(tests)
      // The log comes before the callbacks, because one of them can fail, never end, or end the process
      runLogger.logTestError(args, tests, error)
    }
    if (onEnd) {
      await callWithErrorLog(
        'onEnd',
        onEnd,
        { args, tests, error },
        abortSignal,
        runLogger,
      )
    }
    if (!isReported) {
      return null
    }
    if (onError) {
      await callWithErrorLog(
        'onError',
        onError,
        { error, args, tests },
        abortSignal,
        runLogger,
      )
    }
    if (pauseDebuggerOnError && pauseInDebugger(clockTime)) {
      await debugVariant(args)
    }
    throw error
  }

  /**
   * Repeats a failed variant as long as it fails and the user stays in the debugger. The repeats should not change the
   * result of the run, because a process that the system stops for a while looks the same as one whose user stays in the
   * debugger
   */
  async function debugVariant(args: ArgsWithSeed<Args>): Promise<void> {
    for (let i = 0; i < DEBUG_REPEATS_MAX; i++) {
      runLogger.logDebug(`debug iteration: ${i}`)
      const { tests } = state
      state.tests++
      try {
        // eslint-disable-next-line no-await-in-loop -- The user steps through one repeat after another
        if (await callTest(args, tests, true)) {
          return
        }
      } catch {
        // An error of a callback, which is logged already. The repeat has failed by it
      }
      if (abortSignal.aborted || !pauseInDebugger(clockTime)) {
        return
      }
    }
  }

  return callTest
}
