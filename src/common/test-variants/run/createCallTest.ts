import {
  type IClock,
  isPromiseLike,
  type Obj,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { RunLogger } from '../log/RunLogger'
import type {
  ArgsWithSeed,
  OnTestEndCallback,
  TestEndEvent,
  TestIterations,
  TestStartEvent,
  TestVariantsRunOptionsBase,
  TestVariantsTest,
  TestVariantsTestOptions,
  TestVariantsTestResult,
} from '../types'
import {
  callWithTimeout,
  createTimeoutError,
  InterruptedCall,
} from './callWithTimeout'
import type { RunState } from './createRunState'
import { type FailedCallback, FailedTest } from './FailedTest'

/**
 * Runs one test, with onStart before it and onEnd after it, and gives its iterations. If the test or one of these callbacks
 * fails, or if an abort of the run keeps the test from starting, gives the failure instead. For a test that has failed
 * itself, onEnd is not called yet then
 */
export type CallTest<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  testIndex: number,
  /** With true, the test repeats a failed one for a user in the debugger. It then has no timeout, and is not reported */
  isRepeat?: null | boolean,
) => PromiseOrValue<TestIterations | FailedTest<Args>>

type CallTestOptions<Args extends Obj> = Pick<
  TestVariantsRunOptionsBase<Args>,
  'onStart' | 'onEnd' | 'timeout'
> & {
  /** The second argument of the test. With a timeout, each test gets a signal of its own, which also aborts with this one */
  testOptions: TestVariantsTestOptions
  /** Only for the failures, which log what fails after them */
  runLogger: Pick<RunLogger, 'logError' | 'format'>
  clockInternal: IClock
  state: RunState<Args>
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
  const { onStart, onEnd, testOptions, runLogger, state } = options
  const { abortSignal } = testOptions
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

  function callTest(
    args: ArgsWithSeed<Args>,
    testIndex: number,
    isRepeat?: null | boolean,
  ): PromiseOrValue<TestIterations | FailedTest<Args>> {
    if (!onStart) {
      return callTestAfterStart(args, testIndex, isRepeat)
    }
    const event: TestStartEvent<Args> = { args, testIndex }

    function onStartFail(error: unknown): FailedTest<Args> {
      return failTest(error, event, isRepeat, 'onStart')
    }

    let promiseOrVoid: PromiseLikeOrValue<void>
    try {
      promiseOrVoid = onStart(event)
    } catch (error) {
      return onStartFail(error)
    }
    return isPromiseLike(promiseOrVoid)
      ? promiseLikeToPromise(promiseOrVoid).then(
          () => callTestAfterStart(args, testIndex, isRepeat),
          onStartFail,
        )
      : callTestAfterStart(args, testIndex, isRepeat)
  }

  /** The part of callTest after onStart */
  // eslint-disable-next-line max-lines-per-function -- Its two ends, onTestEnd and onTestFail, share the start and the timeout of the test
  function callTestAfterStart(
    args: ArgsWithSeed<Args>,
    testIndex: number,
    isRepeat: null | undefined | boolean,
  ): PromiseOrValue<TestIterations | FailedTest<Args>> {
    // The run can have been aborted while onStart lasted. The test then ends like one that the abort has interrupted, so that
    // onEnd can close what onStart has opened
    if (abortSignal.aborted) {
      return failTest(abortSignal.reason, { args, testIndex }, isRepeat)
    }

    const timeStart = clockTime.value()
    // Not only at the end, because a parallel run can start many tests before any of them ends
    state.timeLastTest = timeStart
    let timeout: null | undefined | number

    /** Call it when the test has ended without an error, or when its timeout has interrupted it */
    function onTestEnd(
      value: TestVariantsTestResult | InterruptedCall,
      isAsync: boolean,
    ): PromiseOrValue<TestIterations | FailedTest<Args>> {
      const duration = recordTestEnd(timeStart)
      if (value instanceof InterruptedCall) {
        return failTest(value.error, { args, testIndex }, isRepeat, null, value)
      }
      // No timer can interrupt a test while it blocks the thread, so it can end by itself after its timeout
      if (timeout && duration > timeout) {
        return failTest(
          createTimeoutError(timeout),
          { args, testIndex },
          isRepeat,
        )
      }
      const result = normalizeTestResult(value, isAsync)
      return onEnd
        ? endPassedTest(onEnd, args, testIndex, result, isRepeat)
        : result
    }

    function onTestFail(error: unknown): FailedTest<Args> {
      recordTestEnd(timeStart)
      return failTest(error, { args, testIndex }, isRepeat)
    }

    let promiseOrValue: PromiseLikeOrValue<
      TestVariantsTestResult | InterruptedCall
    >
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
            clockTime,
          )
        : test(args, testOptions)
    } catch (error) {
      return onTestFail(error)
    }

    return isPromiseLike(promiseOrValue)
      ? promiseLikeToPromise(promiseOrValue).then(
          value => onTestEnd(value, true),
          onTestFail,
        )
      : onTestEnd(promiseOrValue, false)
  }

  /** Calls onEnd for a test that has passed. Gives the result of the test, or its failure if onEnd throws */
  function endPassedTest(
    callback: OnTestEndCallback<Args>,
    args: ArgsWithSeed<Args>,
    testIndex: number,
    result: TestIterations,
    isRepeat: null | undefined | boolean,
  ): PromiseOrValue<TestIterations | FailedTest<Args>> {
    const event: TestEndEvent<Args> = { args, testIndex, result }

    function onEndFail(error: unknown): FailedTest<Args> {
      return failTest(error, event, isRepeat, 'onEnd')
    }

    let promiseOrVoid: PromiseLikeOrValue<void>
    try {
      promiseOrVoid = callback(event)
    } catch (error) {
      return onEndFail(error)
    }
    return isPromiseLike(promiseOrVoid)
      ? promiseLikeToPromise(promiseOrVoid).then(() => result, onEndFail)
      : result
  }

  /**
   * Gives the failure of a test. Call it at the moment when the test fails, because the run should start no other test from
   * then on. If a callback has thrown the error, callbackName names it, and `event` is the one that it has got
   */
  function failTest(
    error: unknown,
    event: TestStartEvent<Args>,
    isRepeat: null | undefined | boolean,
    callbackName?: null | FailedCallback<Args>['name'],
    interruptedCall?: null | InterruptedCall,
  ): FailedTest<Args> {
    const { args, testIndex } = event
    // An abort of the run, by the user or by the error of another variant, makes the running tests fail too. Such an error
    // tells nothing about its own variant. An abort that comes later is not the reason of the error
    const isReported = !isRepeat && !abortSignal.aborted
    const failedTest = new FailedTest(runLogger, {
      error,
      args,
      testIndex,
      isReported,
      failedCallback: callbackName ? { name: callbackName, event } : null,
      interruptedCall,
    })
    if (isReported) {
      // The first error is also the best one until now
      state.bestFailedTest ??= failedTest
    }
    state.failedTests.add(testIndex)
    return failedTest
  }

  return callTest
}
