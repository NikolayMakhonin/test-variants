import {
  combineAbortSignals,
  isPromiseLike,
  type Obj,
  type PromiseOrValue,
  TimeoutError,
} from '@flemist/simple-utils'
import type {
  ArgsWithSeed,
  TestIterations,
  TestVariantsTest,
  TestVariantsTestOptions,
  TestVariantsTestResult,
} from './types'
import { callWithErrorLog } from './run/callWithErrorLog'
import type {
  TestVariantsCreateTestRunOptions,
  TestVariantsTestRun,
} from './run/types'
import { NowObservable } from './NowObservable'
import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'

/** Minimum pause time (ms) to detect JS debugger stepping */
const DEBUG_PAUSE_THRESHOLD_MS = 50
/** Maximum debug iterations before throwing error */
const MAX_DEBUG_ITERATIONS = 5

type CreateTimeoutPromiseOptions = {
  timeout: number
  timeStart?: null | number
  abortSignal: IAbortSignalFast
}

// Неверное решение, т.к. оно просто повесит процесс навечно, если в тесте ожидается макротаск
function createTimeoutPromise(
  options: CreateTimeoutPromiseOptions,
): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    const abortSignal = options.abortSignal
    if (abortSignal.aborted) {
      reject(abortSignal.reason)
      return
    }
    const timeStart = options.timeStart ?? Date.now()
    const timeout = options.timeout
    function check() {
      if (abortSignal.aborted) {
        reject(abortSignal.reason)
        return
      }
      if (Date.now() - timeStart > timeout) {
        reject(
          new TimeoutError(
            `[test-variants] test timeout ${timeout}ms exceeded`,
          ),
        )
        return
      }
      Promise.resolve().then(check)
    }

    Promise.resolve().then(check)
  })
}

function resolveTimeout<Args extends Obj>(
  timeout:
    null | undefined | number | ((args: Args) => number | null | undefined),
  args: Args,
): number | null {
  if (timeout == null) {
    return null
  }
  if (typeof timeout === 'number') {
    return timeout
  }
  return timeout(args) ?? null
}

function createTimeoutError(timeout: number): TimeoutError {
  return new TimeoutError(`[test-variants] test timeout ${timeout}ms exceeded`)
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

export function createTestRun<Args extends Obj>(
  test: TestVariantsTest<Args>,
  options: TestVariantsCreateTestRunOptions<Args>,
): TestVariantsTestRun<Args> {
  const logOptions = options.log
  const pauseDebuggerOnError = options.pauseDebuggerOnError ?? true
  const onStart = options.onStart
  const onEnd = options.onEnd
  const onError = options.onError
  const state = options.state
  const clockInternal = options.clockInternal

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

  /**
   * Stops in the debugger when one is attached.
   * Returns true when the user has stepped through the code there, so the variant should repeat.
   */
  function pauseInDebugger(debugIteration: number): boolean {
    if (!pauseDebuggerOnError) {
      return false
    }

    const timeBeforeDebugger = clockInternal.time.value()
    // eslint-disable-next-line no-debugger
    debugger
    const pauseDuration = clockInternal.time.value() - timeBeforeDebugger

    if (
      pauseDuration <= DEBUG_PAUSE_THRESHOLD_MS ||
      debugIteration >= MAX_DEBUG_ITERATIONS
    ) {
      return false
    }

    if (logOptions.debug) {
      logOptions.func(
        'debug',
        `[test-variants] debug iteration: ${debugIteration}`,
      )
    }
    return true
  }

  const nowObservable = new NowObservable(100, clockInternal)

  /** Runs the test, and interrupts an async test with TimeoutError when it runs longer than timeout */
  function testWithTimeout(
    args: ArgsWithSeed<Args>,
    testOptions: TestVariantsTestOptions,
    timeout: number,
    timeStart: number,
  ): PromiseOrValue<TestVariantsTestResult> {
    const abortController = new AbortControllerFast()
    const promiseOrValue = test(args, {
      abortSignal: combineAbortSignals(
        testOptions.abortSignal,
        abortController.signal,
      ),
      clock: testOptions.clock,
    })
    if (!isPromiseLike(promiseOrValue)) {
      return promiseOrValue
    }

    return new Promise((resolve, reject) => {
      const unsubscribe = nowObservable.subscribe(time => {
        if (time - timeStart > timeout) {
          abortController.abort(createTimeoutError(timeout))
        }
      })
      // TimeoutError should end the wait at once, because the test can ignore the abort
      // or answer it with an error of its own
      abortController.signal.subscribe(error => {
        unsubscribe()
        reject(error)
      })
      promiseOrValue.then(
        value => {
          unsubscribe()
          resolve(value)
        },
        error => {
          unsubscribe()
          reject(error)
        },
      )
    })
  }

  function updateMaxTestDuration(duration: number): void {
    if (duration > state.maxTestDuration) {
      state.maxTestDuration = duration
    }
  }

  /**
   * Runs the test once. When the test fails, its error is reported and thrown.
   * A repeat of a failed variant in the debugger passes onRepeatFail, which is called instead
   */
  function testRunOnce(
    args: ArgsWithSeed<Args>,
    tests: number,
    testOptions: TestVariantsTestOptions,
    onRepeatFail?: null | (() => void),
  ): PromiseOrValue<void | TestIterations> {
    const promiseOrVoid =
      onStart &&
      callWithErrorLog('onStart', onStart, { args, tests }, logOptions)
    if (isPromiseLike(promiseOrVoid)) {
      return promiseOrVoid.then(() =>
        testRunAfterStart(args, tests, testOptions, onRepeatFail),
      )
    }
    return testRunAfterStart(args, tests, testOptions, onRepeatFail)
  }

  /** The part of testRunOnce after onStart */
  function testRunAfterStart(
    args: ArgsWithSeed<Args>,
    tests: number,
    testOptions: TestVariantsTestOptions,
    onRepeatFail: null | undefined | (() => void),
  ): PromiseOrValue<void | TestIterations> {
    const timeStart = clockInternal.time.value()
    let timeout: number | null = null

    function onTestSuccess(
      value: TestVariantsTestResult,
      isAsync: boolean,
    ): PromiseOrValue<void | TestIterations> {
      const duration = clockInternal.time.value() - timeStart
      // A test can exceed its timeout and still end by itself, because testWithTimeout
      // checks the time once in 100 ms, and never while the test blocks the thread
      if (timeout && duration > timeout) {
        return onTestFail(createTimeoutError(timeout))
      }

      updateMaxTestDuration(duration)
      const result = normalizeTestResult(value, isAsync)
      const promiseOrVoid =
        onEnd &&
        callWithErrorLog('onEnd', onEnd, { args, tests, result }, logOptions)
      if (isPromiseLike(promiseOrVoid)) {
        return promiseOrVoid.then(() => result)
      }
      return result
    }

    function onTestFail(error: unknown): PromiseOrValue<void> {
      updateMaxTestDuration(clockInternal.time.value() - timeStart)
      // A test that fails after the abort of the run, by the user or by the error of another variant,
      // fails because of the abort, so its error tells nothing about its own variant.
      // An abort that comes later, while onEnd lasts, is not the reason of the error
      const isInterrupted = testOptions.abortSignal.aborted

      // The log comes before the callbacks, because one of them can fail, never end, or end the process
      if (!isInterrupted && !onRepeatFail) {
        logTestError(error, args, tests)
      }

      function afterOnEnd(): PromiseOrValue<void> {
        if (isInterrupted) {
          return
        }
        if (onRepeatFail) {
          return onRepeatFail()
        }
        return handleFirstError(error, args, tests, testOptions)
      }

      const promiseOrVoid =
        onEnd &&
        callWithErrorLog('onEnd', onEnd, { args, tests, error }, logOptions)
      return isPromiseLike(promiseOrVoid)
        ? promiseOrVoid.then(afterOnEnd)
        : afterOnEnd()
    }

    let promiseOrValue: PromiseOrValue<TestVariantsTestResult>
    try {
      timeout = resolveTimeout(options.timeout, args)
      promiseOrValue = timeout
        ? testWithTimeout(args, testOptions, timeout, timeStart)
        : test(args, testOptions)
    } catch (error) {
      return onTestFail(error)
    }

    if (isPromiseLike(promiseOrValue)) {
      return promiseOrValue.then(
        value => onTestSuccess(value, true),
        onTestFail,
      )
    }
    return onTestSuccess(promiseOrValue, false)
  }

  /**
   * Reports the first error of a variant to onError, then throws it.
   * The errors of its repeats in the debugger are not reported
   */
  function handleFirstError(
    error: unknown,
    args: ArgsWithSeed<Args>,
    tests: number,
    testOptions: TestVariantsTestOptions,
  ): PromiseOrValue<void> {
    const promiseOrVoid =
      onError &&
      callWithErrorLog('onError', onError, { error, args, tests }, logOptions)
    if (isPromiseLike(promiseOrVoid)) {
      return promiseOrVoid.then(() => throwFirstError(error, args, testOptions))
    }
    return throwFirstError(error, args, testOptions)
  }

  /** The part of handleFirstError after onError */
  function throwFirstError(
    error: unknown,
    args: ArgsWithSeed<Args>,
    testOptions: TestVariantsTestOptions,
  ): Promise<never> {
    if (pauseInDebugger(0)) {
      return debugVariant(error, args, testOptions)
    }
    throw error
  }

  /**
   * Repeats a failed variant while the user steps through it in the debugger, then throws its first error.
   * A process that the system stops for a while looks the same as such a user,
   * so the repeats must not change the result of the run.
   */
  async function debugVariant(
    firstError: unknown,
    args: ArgsWithSeed<Args>,
    testOptions: TestVariantsTestOptions,
  ): Promise<never> {
    state.debugVariants++
    try {
      let debugIteration = 0
      let shouldRepeat = true
      while (shouldRepeat) {
        debugIteration++
        shouldRepeat = false
        const tests = state.tests
        state.tests++
        await testRunOnce(args, tests, testOptions, () => {
          shouldRepeat = pauseInDebugger(debugIteration)
        })
      }
    } finally {
      state.debugVariants--
    }
    throw firstError
  }

  return testRunOnce
}
