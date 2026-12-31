import {
  delay,
  EMPTY_FUNC,
  formatAny,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type {
  TestEndEvent,
  TestIterations,
  TestStartEvent,
  TestVariantsLogType,
  TestVariantsResult,
  TestVariantsRunOptions,
  TestVariantsTestOptions,
} from '../types'
import type { AbortMoment } from './generators/generateAbortMoment'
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

/** Aborts the run from outside, if the test case has this moment for it */
type AbortAtMoment = (tests: number, place: AbortMoment['place']) => void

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
  /** The index of the sync test that runs now, or null */
  #syncTest: number | null = null
  /** How many calls of async callbacks have begun */
  #asyncCallbackCalls = 0
  readonly #timeStart: number
  /** The sum of the iterations that the passed tests have returned. After the first mode begins, without the tests before */
  #iterations = 0
  /** The sum of the async ones among them, always of all passed tests */
  #iterationsAsync = 0
  /** The reason of the abort from outside, after it has come */
  #abortReason: unknown
  /** Whether an error of onModeChange has ended the run */
  #hasModeChangeError = false
  /** The first error that a check has thrown inside of the run */
  #checkError: unknown

  constructor(
    testCase: TestCase,
    callController: CallController,
    errorController: ErrorController,
  ) {
    const {
      variants,
      savedVariants,
      argsWithoutTemplate,
      runOptions,
      testDurations,
      callbackDurations,
    } = testCase
    const { clock } = callController
    this.#testCase = testCase
    this.#callController = callController
    this.#errorController = errorController
    this.#timeStart = clock.time.value()
    this.#runModel = new RunModel({
      variants,
      savedVariants,
      hasArgsWithoutTemplate: argsWithoutTemplate.length > 0,
      runOptions,
      withDelay: [...testDurations, ...callbackDurations].some(o => o > 0),
      clock,
    })
    this.#callbacksInvariant = new CallbacksInvariant(testCase, clock)
    this.#errorInvariant = new ErrorInvariant(testCase, this.#runModel, clock)
    this.#savesInvariant = new SavesInvariant(runOptions, this.#runModel)
    this.#parallelInvariant = new ParallelInvariant(testCase, callController)
    this.#logInvariant = new LogInvariant(testCase, clock)
    this.#testOptionsInvariant = new TestOptionsInvariant(runOptions, clock)
  }

  /**
   * The log and the callbacks that the run should get. Each callback calls abortAtMoment before its end, which can abort the
   * run
   */
  getRunOptions(
    abortAtMoment: AbortAtMoment,
  ): TestVariantsRunOptions<TestArgs> {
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
        abortAtMoment,
        event => {
          callbacks.begin('onStart', event)
          this.#onPick(event.args)
          this.#parallelInvariant.onPick(event.tests, callbacks.activeCount)
        },
        (event, error) => {
          this.#endCallback('onStart', event, error)
        },
      ),
      onEnd: this.#createCallback(
        'onEnd',
        abortAtMoment,
        event => {
          callbacks.begin('onEnd', event)
        },
        (event, error) => {
          this.#endCallback('onEnd', event, error)
        },
      ),
      onError: this.#createCallback(
        'onError',
        abortAtMoment,
        event => {
          callbacks.begin('onError', event)
          this.#logInvariant.onError(event)
        },
        (event, error) => {
          this.#endCallback('onError', event, error)
        },
      ),
      onModeChange: this.#createCallback(
        'onModeChange',
        abortAtMoment,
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
        (_, error) => {
          this.#endModeChange(error)
        },
      ),
    }
  }

  /**
   * Call at the start of a test. isAsync says whether it is an async one. Returns its index, which the run gives only to the
   * callbacks
   */
  onTestStart(
    args: TestArgs,
    testOptions: TestVariantsTestOptions,
    isAsync: boolean,
  ): number {
    return this.#check(() => {
      const isPicked = this.#testCase.callbackTypes.onStart === 'none'
      if (isPicked) {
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
      if (isPicked) {
        const { activeCount } = this.#callbacksInvariant
        this.#parallelInvariant.onPick(tests, activeCount)
      }
      this.#testOptionsInvariant.onTestStart(event, testOptions)
      this.#parallelInvariant.onTestStart(
        tests,
        this.#runModel.timeInterrupted != null,
      )
      if (!isAsync) {
        this.#syncTest = tests
      }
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
      if (!isAsync) {
        this.#syncTest = null
      }
      const { timeoutError, isRunAborted } =
        this.#testOptionsInvariant.onTestEnd(
          tests,
          isAsync,
          this.#runModel.hasAborted,
        )
      // The run fails a test that passes after its timeout
      const isTooLate = timeoutError != null && result != null
      this.#callbacksInvariant.end(
        'test',
        isTooLate ? { args, tests, error: timeoutError } : event,
        isRunAborted,
      )
      if (!result || isTooLate) {
        if (!isRunAborted) {
          this.#onVariantError(tests)
        }
      } else if (this.#testCase.callbackTypes.onEnd === 'none') {
        // Otherwise, the run counts them after onEnd
        this.#countIterations(result)
      }
    })
  }

  /** Call before the abort of the run from outside */
  onAbort(reason: unknown): void {
    this.#abortReason = reason
    this.#runModel.onAbort()
    this.#callbacksInvariant.onAbort(reason)
  }

  /** Call when the run begins to save the args of a failed test */
  onSaveStart(args: TestArgs): void {
    this.#check(() => {
      this.#savesInvariant.onSaveStart(args)
      this.#parallelInvariant.onSaveStart()
    })
  }

  /** Call when this save ends, with the location that the store gives */
  onSaveEnd(location: string): void {
    this.#parallelInvariant.onSaveEnd()
    this.#logInvariant.onSaveEnd(location)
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
    // An error of onModeChange ends the run as early as an abort does
    const isAborted = abortReason != null || this.#hasModeChangeError
    // First, because an unexpected error of the run is the cause of what the other checks would find
    this.#errorInvariant.onRunEnd(result, caughtError, abortReason)
    this.#runModel.onRunEnd()
    this.#callbacksInvariant.onRunEnd()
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
        runningTests: this.#getRunningTests(),
      })
    })
  }

  /**
   * Gives the indexes of the tests that the run knows as running ones, in the order of their starts. The mock clock can run
   * timers while a sync test blocks the thread, which no platform does, so a message can come then too. The run knows such a
   * test only if its onStart has returned a promise, or if it is one of a saved variant
   */
  #getRunningTests(): number[] {
    const { runningTests } = this.#callbacksInvariant
    const isSyncTestKnown =
      this.#runModel.isReplay ||
      this.#testCase.callbackTypes.onStart === 'async'
    return isSyncTestKnown
      ? runningTests
      : runningTests.filter(o => o !== this.#syncTest)
  }

  /** Adds the iterations of a passed test to the sums */
  #countIterations({ iterationsSync, iterationsAsync }: TestIterations): void {
    this.#iterations += iterationsSync + iterationsAsync
    this.#iterationsAsync += iterationsAsync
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
    this.#runModel.onVariantError(this.#variantIndexes[tests], tests)
    this.#errorInvariant.onVariantError(tests)
    this.#parallelInvariant.onVariantError()
  }

  /** Call at the end of the last callback of a failed test, with the error that the run should take for its variant */
  #onVariantErrorEnd(
    { args, tests }: TestEndEvent<TestArgs>,
    error: unknown,
  ): void {
    const event = { error, args, tests }
    const variantIndex = this.#variantIndexes[tests]
    this.#errorInvariant.onError(event, variantIndex)
    this.#savesInvariant.onError(event, variantIndex)
    if (this.#runModel.isReplay) {
      this.#logInvariant.onSavedVariantError(
        this.#runModel.getSavedLocation(tests),
      )
    }
    this.#runModel.onVariantErrorEnd(tests)
    if (this.#runModel.doesErrorEndRun) {
      this.#callbacksInvariant.onAbort(error)
    }
  }

  /**
   * Call when a callback of a test ends, with the error that it throws, or null. The error counts as that of the variant,
   * also when the test itself has failed, but not after an abort of the run. If the test has failed before the abort, its own
   * error stays then
   */
  #endCallback(
    name: Exclude<TestStep, 'test'>,
    event: TestEndEvent<TestArgs>,
    error: Error | null,
  ): void {
    const { tests, result } = event
    const { hasAborted } = this.#runModel
    if (error) {
      this.#callbacksInvariant.onCallbackError(name, tests, hasAborted)
      this.#logInvariant.onCallbackError(name, error, tests, hasAborted)
    } else if (result) {
      // Only onEnd gets a result. The run counts the iterations of a test only when this callback throws nothing
      this.#countIterations(result)
    }
    this.#callbacksInvariant.end(name, event)
    // If it is unknown whether the run has aborted, both errors are possible
    if (error && !hasAborted) {
      this.#onVariantError(tests)
      this.#onVariantErrorEnd(event, error)
    }
    if (name === 'onError' && (!error || hasAborted !== false)) {
      this.#onVariantErrorEnd(event, event.error)
    }
  }

  /**
   * Call when onModeChange ends, with the error that it throws, or null. Such an error ends the run at once, but after an
   * abort of the run it is only logged
   */
  #endModeChange(error: Error | null): void {
    this.#callbacksInvariant.endModeChange()
    if (!error) {
      return
    }
    const doesEndRun = !this.#runModel.hasAborted
    this.#logInvariant.onModeChangeError(error, doesEndRun)
    if (doesEndRun) {
      this.#hasModeChangeError = true
      this.#errorInvariant.onModeChangeError(error)
      this.#runModel.onModeChangeError()
      this.#callbacksInvariant.onAbort(error)
    }
  }

  /**
   * Makes a callback of the run, or nothing when the run should lack it. `end` gets the error that the callback throws, or
   * null. The end of an async callback comes with its promise
   */
  #createCallback<Event extends { tests: number }>(
    name: CallbackName,
    abortAtMoment: AbortAtMoment,
    begin: (event: Event) => void,
    end: (event: Event, error: Error | null) => void,
  ): undefined | ((event: Event) => PromiseOrValue<void>) {
    const type = this.#testCase.callbackTypes[name]
    if (type === 'none') {
      return undefined
    }

    const abortOrCreateError = ({ tests }: Event): Error | null => {
      abortAtMoment(tests, name)
      return name === 'onModeChange'
        ? this.#errorController.createModeChangeError()
        : this.#errorController.createError(name, tests)
    }

    if (type === 'sync') {
      return event => {
        this.#check(() => begin(event))
        const error = abortOrCreateError(event)
        this.#check(() => end(event, error))
        if (error) {
          throw error
        }
      }
    }
    return event => {
      this.#check(() => begin(event))
      const { callbackDurations } = this.#testCase
      const duration =
        callbackDurations[this.#asyncCallbackCalls % callbackDurations.length]
      this.#asyncCallbackCalls++
      const { clock } = this.#callController
      const promise = delay(duration, null, clock).then(() => {
        const error = abortOrCreateError(event)
        if (error) {
          throw error
        }
      })
      // The run adds its own handlers to this promise after these, so they run right after these. No abort can come in
      // between, and the check knows for sure whether the run was aborted before the callback has thrown
      promise
        .then(
          () => this.#check(() => end(event, null)),
          (error: unknown) => this.#check(() => end(event, error as Error)),
        )
        // The error of the check is kept already
        .catch(EMPTY_FUNC)
      return promise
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
