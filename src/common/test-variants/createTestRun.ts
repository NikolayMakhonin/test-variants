import {
  type IClock,
  type IClockTime,
  isPromiseLike,
  type Obj,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { LogOptionsResolved } from './log/logOptions'
import { callWithErrorLog } from './run/callWithErrorLog'
import { callWithTimeout, createTimeoutError } from './run/callWithTimeout'
import type { RunState } from './run/createRunState'
import type { TestVariantsTestRun } from './run/types'
import type {
  ArgsWithSeed,
  TestIterations,
  TestVariantsRunOptions,
  TestVariantsTest,
  TestVariantsTestOptions,
  TestVariantsTestResult,
} from './types'

type TestRunOptions<Args extends Obj> = Pick<
  TestVariantsRunOptions<Args>,
  'onStart' | 'onEnd' | 'onError' | 'timeout' | 'pauseDebuggerOnError'
> & {
  logOptions: LogOptionsResolved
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
  if (value != null && typeof value === 'object') {
    return value
  }
  return isAsync
    ? { iterationsAsync: 1, iterationsSync: 0 }
    : { iterationsAsync: 0, iterationsSync: 1 }
}

/** Creates the function that runs each test of a run */
// eslint-disable-next-line max-lines-per-function -- The functions inside share the test and the options of the run. As the methods of a class, they took up to 21% more time
export function createTestRun<Args extends Obj>(
  test: TestVariantsTest<Args>,
  options: TestRunOptions<Args>,
): TestVariantsTestRun<Args> {
  const { onStart, onEnd, onError, logOptions, state } = options
  const pauseDebuggerOnError = options.pauseDebuggerOnError ?? true
  const clockTime = options.clockInternal.time

  function logTestError(
    error: unknown,
    args: ArgsWithSeed<Args>,
    tests: number,
  ): void {
    if (logOptions.error) {
      logOptions.func(
        'error',
        `[test-variants] error variant: ${logOptions.format(args)}\ntests: ${tests}\n${logOptions.format(error)}`,
      )
    }
  }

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
  function runTest(
    args: ArgsWithSeed<Args>,
    tests: number,
    testOptions: TestVariantsTestOptions,
    isRepeat?: null | boolean,
  ): PromiseOrValue<TestIterations | null> {
    const promiseOrVoid =
      onStart &&
      callWithErrorLog('onStart', onStart, { args, tests }, logOptions)
    return isPromiseLike(promiseOrVoid)
      ? promiseOrVoid.then(() =>
          runTestAfterStart(args, tests, testOptions, isRepeat),
        )
      : runTestAfterStart(args, tests, testOptions, isRepeat)
  }

  /** The part of runTest after onStart */
  // eslint-disable-next-line max-lines-per-function -- Its two ends, onTestSuccess and onTestFail, share the start and the timeout of the test
  function runTestAfterStart(
    args: ArgsWithSeed<Args>,
    tests: number,
    testOptions: TestVariantsTestOptions,
    isRepeat: null | undefined | boolean,
  ): PromiseOrValue<TestIterations | null> {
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
      const promiseOrVoid =
        onEnd &&
        callWithErrorLog('onEnd', onEnd, { args, tests, result }, logOptions)
      return isPromiseLike(promiseOrVoid)
        ? promiseOrVoid.then(() => result)
        : result
    }

    function onTestFail(error: unknown): PromiseOrValue<null> {
      recordTestEnd(timeStart)
      // An abort of the run, by the user or by the error of another variant, makes the running tests fail too. Such an error
      // tells nothing about its own variant. An abort that comes later, while onEnd lasts, is not the reason of the error
      const isReported = !isRepeat && !testOptions.abortSignal.aborted
      // The log comes before the callbacks, because one of them can fail, never end, or end the process
      if (isReported) {
        logTestError(error, args, tests)
      }

      function afterOnEnd(): PromiseOrValue<null> {
        return isReported
          ? handleFirstError(error, args, tests, testOptions)
          : null
      }

      const promiseOrVoid =
        onEnd &&
        callWithErrorLog('onEnd', onEnd, { args, tests, error }, logOptions)
      return isPromiseLike(promiseOrVoid)
        ? promiseOrVoid.then(afterOnEnd)
        : afterOnEnd()
    }

    let promiseOrValue: PromiseLikeOrValue<TestVariantsTestResult>
    try {
      timeout =
        typeof options.timeout === 'function'
          ? options.timeout(args)
          : options.timeout
      promiseOrValue = timeout
        ? callWithTimeout(
            abortSignal => test(args, { ...testOptions, abortSignal }),
            testOptions.abortSignal,
            timeout,
            timeStart,
            clockTime,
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

  /** Calls onError, lets the user debug the variant, and throws the error */
  function handleFirstError(
    error: unknown,
    args: ArgsWithSeed<Args>,
    tests: number,
    testOptions: TestVariantsTestOptions,
  ): Promise<never> {
    function afterOnError(): Promise<never> {
      if (pauseDebuggerOnError && pauseInDebugger(clockTime)) {
        return debugVariant(error, args, testOptions)
      }
      throw error
    }

    const promiseOrVoid =
      onError &&
      callWithErrorLog('onError', onError, { error, args, tests }, logOptions)
    return isPromiseLike(promiseOrVoid)
      ? promiseOrVoid.then(afterOnError)
      : afterOnError()
  }

  /**
   * Repeats a failed variant as long as it fails and the user stays in the debugger, then throws the first error. The
   * repeats should not change the result of the run, because a process that the system stops for a while looks the same as
   * one whose user stays in the debugger
   */
  async function debugVariant(
    firstError: unknown,
    args: ArgsWithSeed<Args>,
    testOptions: TestVariantsTestOptions,
  ): Promise<never> {
    state.debugVariants++
    try {
      for (let i = 0; i < DEBUG_REPEATS_MAX; i++) {
        if (logOptions.debug) {
          logOptions.func('debug', `[test-variants] debug iteration: ${i}`)
        }
        const { tests } = state
        state.tests++
        // eslint-disable-next-line no-await-in-loop -- The user steps through one repeat after another
        const result = await runTest(args, tests, testOptions, true)
        if (
          result ||
          testOptions.abortSignal.aborted ||
          !pauseInDebugger(clockTime)
        ) {
          break
        }
      }
    } finally {
      state.debugVariants--
    }
    throw firstError
  }

  return runTest
}
