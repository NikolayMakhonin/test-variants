import type { PromiseOrValue } from '@flemist/simple-utils'
import type {
  TestEndEvent,
  TestStartEvent,
  TestVariantsLogType,
  TestVariantsResult,
  TestVariantsRunOptions,
  TestVariantsState,
} from '../types'
import type { CallbackName } from './generators/generateCallbackTypes'
import type { TestCase } from './generators/generateTestCase'
import type { CallController } from './helpers/CallController'
import { deepFreezeJsonLike } from './helpers/deepFreezeJsonLike'
import { getParallelLimit } from './helpers/getParallelLimit'
import { log } from './helpers/log'
import { CallbacksInvariant } from './invariants/CallbacksInvariant'
import { CallOptionsInvariant } from './invariants/CallOptionsInvariant'
import { ErrorInvariant } from './invariants/ErrorInvariant'
import { LogInvariant } from './invariants/LogInvariant'
import { ParallelInvariant } from './invariants/ParallelInvariant'
import { isLogEnabled } from './log'
import { RunModel } from './RunModel'
import type { TestArgs } from './types'

/** Checks a run by everything that it shows: its log, its callbacks, its tests, and its end */
export class RunChecker {
  private readonly _testCase: TestCase
  private readonly _callController: CallController
  private readonly _runModel: RunModel
  private readonly _callbacksInvariant: CallbacksInvariant
  private readonly _errorInvariant: ErrorInvariant
  private readonly _parallelInvariant: ParallelInvariant
  private readonly _logInvariant: LogInvariant
  private readonly _callOptionsInvariant: CallOptionsInvariant
  /** The variant of each test, by the index of the test */
  private readonly _variantIndexes: number[] = []
  /** The sum of the iterations that the passed tests have returned */
  private _iterations = 0
  /** The reason of the abort from outside, after it has come */
  private _abortReason: unknown
  /** The first error that a check has thrown inside of the run */
  private _checkError: unknown

  constructor(testCase: TestCase, callController: CallController) {
    const { variants, runOptions, logOptions, testDurations } = testCase
    const { clock } = callController
    this._testCase = testCase
    this._callController = callController
    this._runModel = new RunModel({
      variants,
      runOptions,
      withDelay: testDurations.some(o => o > 0),
      clock,
    })
    this._callbacksInvariant = new CallbacksInvariant(testCase)
    this._errorInvariant = new ErrorInvariant(runOptions, this._runModel)
    this._parallelInvariant = new ParallelInvariant(testCase, callController)
    this._logInvariant = new LogInvariant(
      logOptions,
      getParallelLimit(runOptions.parallel),
    )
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
        event => {
          callbacks.end('onStart', event)
        },
      ),
      onEnd: this._createCallback(
        'onEnd',
        event => {
          callbacks.begin('onEnd', event)
        },
        event => {
          callbacks.end('onEnd', event)
        },
      ),
      onError: this._createCallback(
        'onError',
        event => {
          callbacks.begin('onError', event)
          this._errorInvariant.onError(event, this._variantIndexes[event.tests])
        },
        event => {
          callbacks.end('onError', event)
        },
      ),
      onModeChange: this._createCallback(
        'onModeChange',
        event => {
          callbacks.beginModeChange()
          this._logInvariant.onModeChange(event.modeIndex, event.mode.mode)
          this._runModel.onModeChange(event)
        },
        () => {
          callbacks.endModeChange()
        },
      ),
    }
  }

  /** Call at the start of a test. Returns the index of its variant */
  onTestStart(
    event: TestStartEvent<TestArgs>,
    callOptions: TestVariantsState,
  ): number {
    return this._check(() => {
      this._callbacksInvariant.begin('test', event)
      if (this._testCase.callbackTypes.onStart === 'none') {
        this._onPick(event.args)
      }
      this._callOptionsInvariant.onTestStart(event.args, callOptions)
      this._parallelInvariant.onTest()
      return this._variantIndexes[event.tests]
    })
  }

  /**
   * Call at the end of a test, before it throws its error, with its result or this error. When the abort of its signal has
   * ended the test, the error is the reason of the abort
   */
  onTestEnd(event: TestEndEvent<TestArgs>): void {
    const { args, tests, result } = event
    this._check(() => {
      const { timeoutError, isRunAborted } =
        this._callOptionsInvariant.onTestEnd(tests)
      // The run fails a test that passes after its timeout
      const isTooLate = timeoutError != null && result != null
      this._callbacksInvariant.end(
        'test',
        isTooLate ? { args, tests, error: timeoutError } : event,
        isRunAborted,
      )
      if (result && !isTooLate) {
        this._iterations += result.iterationsSync + result.iterationsAsync
      } else if (!isRunAborted) {
        this._runModel.onError(this._variantIndexes[tests])
        this._parallelInvariant.onError()
      }
    })
  }

  /** Call before the abort of the run from outside */
  onAbort(reason: unknown): void {
    this._abortReason = reason
    this._runModel.onAbort()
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
    const isAborted = abortReason != null
    // First, because an unexpected error of the run is the cause of what the other checks would find
    this._errorInvariant.validateFinal(result, caughtError, abortReason)
    this._runModel.validateFinal()
    this._callbacksInvariant.validateFinal(isAborted)
    if (result != null && result.iterations !== this._iterations) {
      throw new Error(
        `[test][RunChecker] the run returns ${result.iterations} iterations; expected: ${this._iterations}`,
      )
    }
    // An abort, and without findBestError the error of a test, end the run before the message about its end
    const isCompletedSkipped =
      caughtError != null &&
      (isAborted || !this._testCase.runOptions.findBestError)
    this._logInvariant.validateFinal(
      this._errorInvariant.reportedCount,
      isCompletedSkipped,
    )
    this._parallelInvariant.validateFinal(isAborted)
    this._callOptionsInvariant.validateFinal()
  }

  private _onLog(type: TestVariantsLogType, message: string): void {
    if (isLogEnabled()) {
      log(`[${type}] ${message}`)
    }
    this._check(() => {
      this._logInvariant.onLog(type, message, this._callController.callCount)
    })
  }

  /** Call when the run has picked the args of the next test: in onStart, or in a run without it at the start of the test */
  private _onPick(args: TestArgs): void {
    deepFreezeJsonLike(args)
    this._variantIndexes.push(this._runModel.onTest(args))
  }

  /** Makes a callback of the run, or nothing when the run should lack it. The end of an async one comes with its promise */
  private _createCallback<Event>(
    name: CallbackName,
    begin: (event: Event) => void,
    end: (event: Event) => void,
  ): undefined | ((event: Event) => PromiseOrValue<void>) {
    const type = this._testCase.callbackTypes[name]
    if (type === 'none') {
      return undefined
    }
    if (type === 'sync') {
      return event => {
        this._check(() => {
          begin(event)
          end(event)
        })
      }
    }
    return async event => {
      this._check(() => {
        begin(event)
      })
      await Promise.resolve()
      this._check(() => {
        end(event)
      })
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
