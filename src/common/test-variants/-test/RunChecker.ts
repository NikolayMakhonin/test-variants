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
import { CallOptionsInvariant } from './invariants/CallOptionsInvariant'
import { ErrorInvariant } from './invariants/ErrorInvariant'
import { LogInvariant } from './invariants/LogInvariant'
import { ParallelInvariant } from './invariants/ParallelInvariant'
import { SavesInvariant } from './invariants/SavesInvariant'
import { RunModel } from './RunModel'
import type { TestArgs, TestStep } from './types'

/** Checks a run by everything that it shows: its log, its callbacks, its tests, and its end */
export class RunChecker {
  private readonly _testCase: TestCase
  private readonly _callController: CallController
  private readonly _errorController: ErrorController
  private readonly _runModel: RunModel
  private readonly _callbacksInvariant: CallbacksInvariant
  private readonly _errorInvariant: ErrorInvariant
  private readonly _savesInvariant: SavesInvariant
  private readonly _parallelInvariant: ParallelInvariant
  private readonly _logInvariant: LogInvariant
  private readonly _callOptionsInvariant: CallOptionsInvariant
  /** The variant of each test, by the index of the test */
  private readonly _variantIndexes: number[] = []
  /**
   * The index of each test, by its args. The run makes a new object of args for each test. Only the attempts of a saved
   * variant share one, but the next attempt begins after the end of the last one
   */
  private readonly _testIndexes = new Map<TestArgs, number>()
  private readonly _timeStart: number
  /** The sum of the iterations that the passed tests have returned. After the first mode begins, without the tests before */
  private _iterations = 0
  /** The sum of the async ones among them, always of all passed tests */
  private _iterationsAsync = 0
  /** The reason of the abort from outside, after it has come */
  private _abortReason: unknown
  /** The error that onModeChange has thrown */
  private _modeChangeError: Error | null = null
  /** The first error that a check has thrown inside of the run */
  private _checkError: unknown

  constructor(
    testCase: TestCase,
    callController: CallController,
    errorController: ErrorController,
  ) {
    const { variants, savedVariants, runOptions, testDurations } = testCase
    const { clock } = callController
    this._testCase = testCase
    this._callController = callController
    this._errorController = errorController
    this._timeStart = clock.time.value()
    this._runModel = new RunModel({
      variants,
      savedVariants,
      runOptions,
      withDelay: testDurations.some(o => o > 0),
      clock,
    })
    this._callbacksInvariant = new CallbacksInvariant(testCase)
    this._errorInvariant = new ErrorInvariant(runOptions, this._runModel, clock)
    this._savesInvariant = new SavesInvariant(runOptions, this._runModel)
    this._parallelInvariant = new ParallelInvariant(testCase, callController)
    this._logInvariant = new LogInvariant(testCase, clock)
    this._callOptionsInvariant = new CallOptionsInvariant(runOptions, clock)
  }

  /** The log and the callbacks that the run should get */
  getRunOptions(): TestVariantsRunOptions<TestArgs> {
    const callbacks = this._callbacksInvariant
    return {
      log: {
        ...this._testCase.logOptions,
        func: (type, message) => {
          this._onLog(type, message)
        },
      },
      onStart: this._createCallback(
        'onStart',
        event => {
          callbacks.begin('onStart', event)
          this._onPick(event.args)
        },
        event => this._endCallback('onStart', event),
      ),
      onEnd: this._createCallback(
        'onEnd',
        event => {
          callbacks.begin('onEnd', event)
        },
        event => this._endCallback('onEnd', event),
      ),
      onError: this._createCallback(
        'onError',
        event => {
          callbacks.begin('onError', event)
          this._logInvariant.onError(event)
        },
        event => this._endCallback('onError', event),
      ),
      onModeChange: this._createCallback(
        'onModeChange',
        event => {
          if (this._runModel.isReplay) {
            // The result of the run leaves out the tests of the saved variants, with which the run has begun
            this._iterations = 0
            this._parallelInvariant.onReplayEnd()
          }
          callbacks.beginModeChange()
          this._logInvariant.onModeChange(event)
          this._runModel.onModeChange(event)
        },
        () => this._endModeChange(),
      ),
    }
  }

  /** Call at the start of a test. Returns its index, which the run gives only to the callbacks */
  onTestStart(args: TestArgs, callOptions: TestVariantsTestOptions): number {
    return this._check(() => {
      if (this._testCase.callbackTypes.onStart === 'none') {
        this._onPick(args)
      }
      const tests = this._testIndexes.get(args)
      if (tests == null) {
        throw new Error(
          `[test][RunChecker] the test gets the args ${formatAny(args)}; expected: the same object as in onStart`,
        )
      }
      const event: TestStartEvent<TestArgs> = { args, tests }
      this._callbacksInvariant.begin('test', event)
      const isRunInterrupted = this._runModel.timeInterrupted != null
      this._callOptionsInvariant.onTestStart(
        event,
        callOptions,
        isRunInterrupted,
      )
      this._parallelInvariant.onTest(isRunInterrupted)
      return tests
    })
  }

  /**
   * Call at the end of a test, before it throws its error, with its result or this error. When the abort of its signal has
   * ended the test, the error is the reason of the abort. isAsync says whether the test is an async one
   */
  onTestEnd(event: TestEndEvent<TestArgs>, isAsync: boolean): void {
    const { args, tests, result } = event
    this._check(() => {
      const { timeoutError, isRunAborted } =
        this._callOptionsInvariant.onTestEnd(
          tests,
          isAsync,
          this._runModel.timeInterrupted,
        )
      // The run fails a test that passes after its timeout
      const isTooLate = timeoutError != null && result != null
      this._callbacksInvariant.end(
        'test',
        isTooLate ? { args, tests, error: timeoutError } : event,
        isRunAborted,
      )
      if (result && !isTooLate) {
        this._countIterations(result, 1)
      } else if (!isRunAborted) {
        this._onVariantError(tests)
      }
    })
  }

  /** Call before the abort of the run from outside */
  onAbort(reason: unknown): void {
    this._abortReason = reason
    this._runModel.onAbort()
  }

  /** Call when the run begins to save the args of a failed test */
  onSaveStart(args: TestArgs): void {
    this._check(() => {
      this._savesInvariant.onSave(args)
      this._parallelInvariant.onSaveStart()
    })
  }

  /** Call when this save ends */
  onSaveEnd(): void {
    this._parallelInvariant.onSaveEnd()
  }

  /** Call after the end of the run, with what it has returned or thrown */
  validateFinal(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    if (this._checkError != null) {
      throw this._checkError
    }
    const abortReason = this._abortReason
    const modeChangeError = this._modeChangeError
    // An error of onModeChange ends the run as early as an abort does
    const isAborted = abortReason != null || modeChangeError != null
    // First, because an unexpected error of the run is the cause of what the other checks would find
    this._errorInvariant.validateFinal(
      result,
      caughtError,
      abortReason,
      modeChangeError,
    )
    this._runModel.validateFinal()
    this._callbacksInvariant.validateFinal(isAborted)
    if (result != null && result.iterations !== this._iterations) {
      throw new Error(
        `[test][RunChecker] the run returns ${result.iterations} iterations; expected: ${this._iterations}`,
      )
    }
    // A run that an abort or an error ends does not come to the message about its end
    const isCompletedSkipped = this._runModel.timeInterrupted != null
    this._logInvariant.validateFinal(isCompletedSkipped)
    this._savesInvariant.validateFinal(result, caughtError)
    this._parallelInvariant.validateFinal(isAborted)
    this._callOptionsInvariant.validateFinal()
  }

  private _onLog(type: TestVariantsLogType, message: string): void {
    if (isLogEnabled()) {
      log(`[${type}] ${message}`)
    }
    this._check(() => {
      this._logInvariant.onLog(type, message, {
        tests: this._variantIndexes.length,
        time: this._callController.clock.time.value() - this._timeStart,
        iterationsAsync: this._iterationsAsync,
      })
    })
  }

  /** Adds the iterations of a passed test to the sums, or takes them away again with the sign -1 */
  private _countIterations(result: TestIterations, sign: 1 | -1): void {
    const { iterationsSync, iterationsAsync } = result
    this._iterations += sign * (iterationsSync + iterationsAsync)
    this._iterationsAsync += sign * iterationsAsync
  }

  /** Call when the run has picked the args of the next test: in onStart, or in a run without it at the start of the test */
  private _onPick(args: TestArgs): void {
    deepFreezeJsonLike(args)
    this._logInvariant.onTest()
    const tests = this._variantIndexes.length
    const variantIndex = this._runModel.onTest(args)
    this._variantIndexes.push(variantIndex)
    this._testIndexes.set(args, tests)
    this._errorController.onPick(tests, variantIndex)
  }

  /** Call when the test or a callback around it fails, before it throws */
  private _onVariantError(tests: number): void {
    this._runModel.onError(this._variantIndexes[tests])
    this._parallelInvariant.onError()
  }

  /**
   * Call when a callback of a test ends. Gives the error that it should throw, or null. Such an error is the error of the
   * variant, also when the test itself has failed
   */
  private _endCallback(
    name: Exclude<TestStep, 'test'>,
    event: TestEndEvent<TestArgs>,
  ): Error | null {
    const { args, tests, result } = event
    const error = this._errorController.createError(name, tests)
    if (error) {
      this._callbacksInvariant.onCallbackError(tests)
      this._logInvariant.onCallbackError(name, error, tests)
      this._onVariantError(tests)
      if (result) {
        // The run counts the iterations of a test only when its onEnd throws nothing
        this._countIterations(result, -1)
      }
    }
    this._callbacksInvariant.end(name, event)
    if (error || name === 'onError') {
      const variantError: unknown = error ?? event.error
      const errorEvent = { error: variantError, args, tests }
      const variantIndex = this._variantIndexes[tests]
      this._errorInvariant.onError(errorEvent, variantIndex)
      this._savesInvariant.onError(errorEvent, variantIndex)
    }
    return error
  }

  /** Call when onModeChange ends. Gives the error that it should throw, or null. Such an error ends the run at once */
  private _endModeChange(): Error | null {
    this._callbacksInvariant.endModeChange()
    const error = this._errorController.createModeChangeError()
    if (error) {
      this._logInvariant.onModeChangeError(error)
      this._modeChangeError = error
      this._runModel.onAbort()
    }
    return error
  }

  /**
   * Makes a callback of the run, or nothing when the run should lack it. `end` gives the error that the callback should
   * throw, or null. The end of an async callback comes with its promise
   */
  private _createCallback<Event>(
    name: CallbackName,
    begin: (event: Event) => void,
    end: (event: Event) => Error | null,
  ): undefined | ((event: Event) => PromiseOrValue<void>) {
    const type = this._testCase.callbackTypes[name]
    if (type === 'none') {
      return undefined
    }
    if (type === 'sync') {
      return event => {
        const error = this._check(() => {
          begin(event)
          return end(event)
        })
        if (error) {
          throw error
        }
      }
    }
    return async event => {
      this._check(() => {
        begin(event)
      })
      await Promise.resolve()
      const error = this._check(() => end(event))
      if (error) {
        throw error
      }
    }
  }

  /**
   * Runs checks inside of the run, which can lose their error: with findBestError it goes on after an error, and a
   * parallel run throws only its first one. So the first error of a check is kept here, and it aborts the run
   */
  private _check<T>(func: () => T): T {
    try {
      return func()
    } catch (err) {
      this._checkError ??= err
      this._callController.abort(err)
      throw err
    }
  }
}
