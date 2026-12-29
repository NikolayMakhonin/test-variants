import { formatAny, type PromiseOrValue } from '@flemist/simple-utils'
import type {
  TestEndEvent,
  TestIterations,
  TestStartEvent,
  TestVariantsLogType,
  TestVariantsResult,
  TestVariantsRunOptions,
  TestVariantsTestOptions,
} from '../types'
import type { CallbackName } from './generators/generateCallbackTypes'
import type { TestCase } from './generators/generateTestCase'
import type { CallController } from './helpers/CallController'
import { deepFreezeJsonLike } from './helpers/deepFreezeJsonLike'
import type { ErrorController } from './helpers/ErrorController'
import { isLogEnabled, log } from './helpers/log'
import { CallbacksInvariant } from './invariants/CallbacksInvariant'
import { ErrorInvariant } from './invariants/ErrorInvariant'
import { LogInvariant } from './invariants/LogInvariant'
import { ParallelInvariant } from './invariants/ParallelInvariant'
import { SavesInvariant } from './invariants/SavesInvariant'
import { TestOptionsInvariant } from './invariants/TestOptionsInvariant'
import { RunModel } from './RunModel'
import type { TestArgs, TestStep } from './types'

/** Checks a run by everything that it shows: its log, its callbacks, its tests, and its end */
export class RunChecker {
  readonly #testCase: TestCase
  readonly #callController: CallController
  readonly #errorController: ErrorController
  readonly #runModel: RunModel
  readonly #callbacksInvariant: CallbacksInvariant
  readonly #errorInvariant: ErrorInvariant
  readonly #savesInvariant: SavesInvariant
  readonly #parallelInvariant: ParallelInvariant
  readonly #logInvariant: LogInvariant
  readonly #testOptionsInvariant: TestOptionsInvariant
  /** The variant of each test, by the index of the test */
  readonly #variantIndexes: number[] = []
  /**
   * The index of each test, by its args. The run makes a new object of args for each test. Only the attempts of a saved
   * variant share one, but the next attempt begins after the end of the last one
   */
  readonly #testIndexes = new Map<TestArgs, number>()
  readonly #timeStart: number
  /** The sum of the iterations that the passed tests have returned. After the first mode begins, without the tests before */
  #iterations = 0
  /** The sum of the async ones among them, always of all passed tests */
  #iterationsAsync = 0
  /** The reason of the abort from outside, after it has come */
  #abortReason: unknown
  /** The error that onModeChange has thrown */
  #modeChangeError: Error | null = null
  /** The first error that a check has thrown inside of the run */
  #checkError: unknown

  constructor(
    testCase: TestCase,
    callController: CallController,
    errorController: ErrorController,
  ) {
    const { variants, savedVariants, runOptions, testDurations } = testCase
    const { clock } = callController
    this.#testCase = testCase
    this.#callController = callController
    this.#errorController = errorController
    this.#timeStart = clock.time.value()
    this.#runModel = new RunModel({
      variants,
      savedVariants,
      runOptions,
      withDelay: testDurations.some(o => o > 0),
      clock,
    })
    this.#callbacksInvariant = new CallbacksInvariant(testCase)
    this.#errorInvariant = new ErrorInvariant(runOptions, this.#runModel, clock)
    this.#savesInvariant = new SavesInvariant(runOptions, this.#runModel)
    this.#parallelInvariant = new ParallelInvariant(testCase, callController)
    this.#logInvariant = new LogInvariant(testCase, clock)
    this.#testOptionsInvariant = new TestOptionsInvariant(runOptions, clock)
  }

  /** The log and the callbacks that the run should get */
  getRunOptions(): TestVariantsRunOptions<TestArgs> {
    const callbacks = this.#callbacksInvariant
    return {
      log: {
        ...this.#testCase.logOptions,
        func: (type, message) => {
          this.#onLog(type, message)
        },
      },
      onStart: this.#createCallback(
        'onStart',
        event => {
          callbacks.begin('onStart', event)
          this.#onPick(event.args)
        },
        event => this.#endCallback('onStart', event),
      ),
      onEnd: this.#createCallback(
        'onEnd',
        event => {
          callbacks.begin('onEnd', event)
        },
        event => this.#endCallback('onEnd', event),
      ),
      onError: this.#createCallback(
        'onError',
        event => {
          callbacks.begin('onError', event)
          this.#logInvariant.onError(event)
        },
        event => this.#endCallback('onError', event),
      ),
      onModeChange: this.#createCallback(
        'onModeChange',
        event => {
          if (this.#runModel.isReplay) {
            // The result of the run leaves out the tests of the saved variants, with which the run has begun
            this.#iterations = 0
            this.#parallelInvariant.onReplayEnd()
          }
          callbacks.beginModeChange()
          this.#logInvariant.onModeChange(event)
          this.#runModel.onModeChange(event)
        },
        () => this.#endModeChange(),
      ),
    }
  }

  /** Call at the start of a test. Returns its index, which the run gives only to the callbacks */
  onTestStart(args: TestArgs, testOptions: TestVariantsTestOptions): number {
    return this.#check(() => {
      if (this.#testCase.callbackTypes.onStart === 'none') {
        this.#onPick(args)
      }
      const tests = this.#testIndexes.get(args)
      if (tests == null) {
        throw new Error(
          `[test][RunChecker] the test gets the args ${formatAny(args)}; expected: the same object as in onStart`,
        )
      }
      const event: TestStartEvent<TestArgs> = { args, tests }
      this.#callbacksInvariant.begin('test', event)
      const isRunInterrupted = this.#runModel.timeInterrupted != null
      this.#testOptionsInvariant.onTestStart(
        event,
        testOptions,
        isRunInterrupted,
      )
      this.#parallelInvariant.onTestStart(isRunInterrupted)
      return tests
    })
  }

  /**
   * Call at the end of a test, before it throws its error, with its result or this error. When the abort of its signal has
   * ended the test, the error is the reason of the abort. isAsync says whether the test is an async one
   */
  onTestEnd(event: TestEndEvent<TestArgs>, isAsync: boolean): void {
    const { args, tests, result } = event
    this.#check(() => {
      const { timeoutError, isRunAborted } =
        this.#testOptionsInvariant.onTestEnd(
          tests,
          isAsync,
          this.#runModel.timeInterrupted,
        )
      // The run fails a test that passes after its timeout
      const isTooLate = timeoutError != null && result != null
      this.#callbacksInvariant.end(
        'test',
        isTooLate ? { args, tests, error: timeoutError } : event,
        isRunAborted,
      )
      if (result && !isTooLate) {
        this.#countIterations(result, 1)
      } else if (!isRunAborted) {
        this.#onVariantError(tests)
      }
    })
  }

  /** Call before the abort of the run from outside */
  onAbort(reason: unknown): void {
    this.#abortReason = reason
    this.#runModel.onAbort()
  }

  /** Call when the run begins to save the args of a failed test */
  onSaveStart(args: TestArgs): void {
    this.#check(() => {
      this.#savesInvariant.onSaveStart(args)
      this.#parallelInvariant.onSaveStart()
    })
  }

  /** Call when this save ends */
  onSaveEnd(): void {
    this.#parallelInvariant.onSaveEnd()
  }

  /** Call after the end of the run, with what it has returned or thrown */
  onRunEnd(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    if (this.#checkError != null) {
      throw this.#checkError
    }
    const abortReason = this.#abortReason
    const modeChangeError = this.#modeChangeError
    // An error of onModeChange ends the run as early as an abort does
    const isAborted = abortReason != null || modeChangeError != null
    // First, because an unexpected error of the run is the cause of what the other checks would find
    this.#errorInvariant.onRunEnd(
      result,
      caughtError,
      abortReason,
      modeChangeError,
    )
    this.#runModel.onRunEnd()
    this.#callbacksInvariant.onRunEnd(isAborted)
    if (result != null && result.iterations !== this.#iterations) {
      throw new Error(
        `[test][RunChecker] the run returns ${result.iterations} iterations; expected: ${this.#iterations}`,
      )
    }
    // A run that an abort or an error ends does not come to the message about its end
    const isCompletedSkipped = this.#runModel.timeInterrupted != null
    this.#logInvariant.onRunEnd(isCompletedSkipped)
    this.#savesInvariant.onRunEnd(result, caughtError)
    this.#parallelInvariant.onRunEnd(isAborted)
    this.#testOptionsInvariant.onRunEnd()
  }

  #onLog(type: TestVariantsLogType, message: string): void {
    if (isLogEnabled()) {
      log(`[${type}] ${message}`)
    }
    this.#check(() => {
      this.#logInvariant.onLog(type, message, {
        tests: this.#variantIndexes.length,
        time: this.#callController.clock.time.value() - this.#timeStart,
        iterationsAsync: this.#iterationsAsync,
      })
    })
  }

  /** Adds the iterations of a passed test to the sums, or takes them away again with the sign -1 */
  #countIterations(result: TestIterations, sign: 1 | -1): void {
    const { iterationsSync, iterationsAsync } = result
    this.#iterations += sign * (iterationsSync + iterationsAsync)
    this.#iterationsAsync += sign * iterationsAsync
  }

  /** Call when the run has picked the args of the next test: in onStart, or in a run without it at the start of the test */
  #onPick(args: TestArgs): void {
    deepFreezeJsonLike(args)
    this.#logInvariant.onPick()
    const tests = this.#variantIndexes.length
    const variantIndex = this.#runModel.onPick(args)
    this.#variantIndexes.push(variantIndex)
    this.#testIndexes.set(args, tests)
    this.#errorController.onPick(tests, variantIndex)
  }

  /** Call when the test or a callback around it fails, before it throws */
  #onVariantError(tests: number): void {
    this.#runModel.onVariantError(this.#variantIndexes[tests])
    this.#parallelInvariant.onVariantError()
  }

  /**
   * Call when a callback of a test ends. Gives the error that it should throw, or null. Such an error is the error of the
   * variant, also when the test itself has failed
   */
  #endCallback(
    name: Exclude<TestStep, 'test'>,
    event: TestEndEvent<TestArgs>,
  ): Error | null {
    const { args, tests, result } = event
    const error = this.#errorController.createError(name, tests)
    if (error) {
      this.#callbacksInvariant.onCallbackError(tests)
      this.#logInvariant.onCallbackError(name, error, tests)
      this.#onVariantError(tests)
      if (result) {
        // The run counts the iterations of a test only when its onEnd throws nothing
        this.#countIterations(result, -1)
      }
    }
    this.#callbacksInvariant.end(name, event)
    if (error || name === 'onError') {
      const variantError: unknown = error ?? event.error
      const errorEvent = { error: variantError, args, tests }
      const variantIndex = this.#variantIndexes[tests]
      this.#errorInvariant.onError(errorEvent, variantIndex)
      this.#savesInvariant.onError(errorEvent, variantIndex)
    }
    return error
  }

  /** Call when onModeChange ends. Gives the error that it should throw, or null. Such an error ends the run at once */
  #endModeChange(): Error | null {
    this.#callbacksInvariant.endModeChange()
    const error = this.#errorController.createModeChangeError()
    if (error) {
      this.#logInvariant.onModeChangeError(error)
      this.#modeChangeError = error
      this.#runModel.onAbort()
    }
    return error
  }

  /**
   * Makes a callback of the run, or nothing when the run should lack it. `end` gives the error that the callback should
   * throw, or null. The end of an async callback comes with its promise
   */
  #createCallback<Event>(
    name: CallbackName,
    begin: (event: Event) => void,
    end: (event: Event) => Error | null,
  ): undefined | ((event: Event) => PromiseOrValue<void>) {
    const type = this.#testCase.callbackTypes[name]
    if (type === 'none') {
      return undefined
    }
    if (type === 'sync') {
      return event => {
        const error = this.#check(() => {
          begin(event)
          return end(event)
        })
        if (error) {
          throw error
        }
      }
    }
    return async event => {
      this.#check(() => {
        begin(event)
      })
      await Promise.resolve()
      const error = this.#check(() => end(event))
      if (error) {
        throw error
      }
    }
  }

  /**
   * Runs checks inside of the run, which can lose their error: with findBestError it goes on after an error, and a
   * parallel run throws only its first one. So the first error of a check is kept here, and it aborts the run
   */
  #check<T>(func: () => T): T {
    try {
      return func()
    } catch (err) {
      this.#checkError ??= err
      this.#callController.abort(err)
      throw err
    }
  }
}
