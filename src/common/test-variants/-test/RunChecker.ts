import {
  delay,
  EMPTY_FUNC,
  formatAny,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type {
  ModeChangeEvent,
  SavedVariant,
  TestEndEvent,
  TestErrorEvent,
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
import { ErrorOfLibrary } from './helpers/ErrorOfLibrary'
import { getArgKeysNotFoundAgain } from './helpers/getArgKeysNotFoundAgain'
import { isLogEnabled, log } from './helpers/log'
import { CallbacksInvariant } from './invariants/CallbacksInvariant'
import { ErrorInvariant } from './invariants/ErrorInvariant'
import { LogInvariant } from './invariants/LogInvariant'
import { ParallelInvariant } from './invariants/ParallelInvariant'
import {
  type SaveExpectation,
  SavesInvariant,
} from './invariants/SavesInvariant'
import { TestOptionsInvariant } from './invariants/TestOptionsInvariant'
import { RunModel } from './RunModel'
import type { RunningTest, TestArgs, TestStep } from './types'

/** Stands in the message about the error of an interrupted test, where a message about the error of a callback has its name */
const INTERRUPTED_TEST = 'the test after its timeout'

/** Aborts the run from outside, if the test case has this moment for it */
type AbortAtMoment = (testIndex: number, place: AbortMoment['place']) => void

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
  /** The errors that interrupted tests have thrown while the run saved their variants, by the index of the test */
  readonly #errorsDuringSave = new Map<number, Error>()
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
  /**
   * When the run has shown something last: a message, a callback, a test, or a save. At its end, the run waits for a
   * macrotask, and meanwhile the clock can move on to the end of a test that the run has given up
   */
  #timeLastEvent = 0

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
    const { logOptions } = this.#testCase
    return {
      log: logOptions && {
        ...logOptions,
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
          if (!callbacks.isRepeat(event.args)) {
            this.#parallelInvariant.onPick(
              event.testIndex,
              callbacks.activeCount,
            )
          }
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
          this.#errorInvariant.onReported(event.testIndex)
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
      const testIndex = this.#testIndexes.get(args)
      if (testIndex == null) {
        throw new Error(
          `[test][RunChecker] the test gets the args ${formatAny(args)}; expected: the same object as in onStart`,
        )
      }
      const event: TestStartEvent<TestArgs> = { args, testIndex }
      const isRepeat = this.#callbacksInvariant.isRepeat(args)
      const timeGivenUp = this.#testOptionsInvariant.onTestStart(
        event,
        testOptions,
        isAsync,
        isRepeat,
      )
      this.#callbacksInvariant.beginTest(event, timeGivenUp)
      if (!isRepeat) {
        if (isPicked) {
          const { activeCount } = this.#callbacksInvariant
          this.#parallelInvariant.onPick(testIndex, activeCount)
        }
        this.#parallelInvariant.onTestStart(
          testIndex,
          this.#runModel.timeInterrupted != null,
        )
      }
      if (!isAsync) {
        this.#syncTest = testIndex
      }
      return testIndex
    })
  }

  /**
   * Call at the end of a test, before it throws its error, with its result or this error. When the abort of its signal has
   * ended the test, the error is the reason of the abort. isAsync says whether the test is an async one
   */
  onTestEnd(event: TestEndEvent<TestArgs>, isAsync: boolean): void {
    const { args, testIndex, result } = event
    this.#check(() => {
      if (!isAsync) {
        this.#syncTest = null
      }
      this.#callbacksInvariant.stopTest(testIndex)
      const { timeoutError, isInterrupted, isRunAborted } =
        this.#testOptionsInvariant.onTestEnd(
          testIndex,
          isAsync,
          this.#runModel.hasAborted,
          o => this.#callbacksInvariant.isAbortReason(o),
        )
      if (result && !timeoutError) {
        this.#callbacksInvariant.passTest(testIndex, result)
        if (this.#testCase.callbackTypes.onEnd === 'none') {
          // Otherwise, the run counts them after onEnd
          this.#countIterations(args, result)
        }
        this.#endStep('test', testIndex)
        return
      }
      // The run fails a test that passes after its timeout. After an abort of the run, the timeout can have interrupted the test
      // before this end, and then it fails the test in place of the own error of the test
      const error: unknown =
        result || isInterrupted ? timeoutError : event.error
      this.#failTest({ args, testIndex, error }, !isRunAborted)
    })
  }

  /** Call when the signal of an async test aborts while the test runs, with the reason of the abort as the error */
  onTestAbort(event: TestErrorEvent<TestArgs>): void {
    if (this.#testCase.isAbortable) {
      this.onTestEnd(event, true)
      return
    }
    // The test goes on. An abort of the run changes nothing for it, while its timeout fails it at this moment
    if (!this.#callbacksInvariant.isAbortReason(event.error)) {
      this.#check(() => {
        this.#testOptionsInvariant.onTimeout(event)
        this.#failTest(event, true)
      })
    }
  }

  /** Whether the timeout of the test has failed it, while the test itself still goes on */
  isTestInterrupted(testIndex: number): boolean {
    return this.#callbacksInvariant.isTestInterrupted(testIndex)
  }

  /** Whether the run no longer waits for the end of the test, because its timeout has passed twice */
  isTestGivenUp(testIndex: number): boolean {
    return this.#callbacksInvariant.isTestGivenUp(testIndex)
  }

  /**
   * Call when an interrupted test itself ends, with the error that it throws, or null. The run tells this error beside that of
   * the timeout, unless it has given the test up
   */
  onInterruptedTestEnd(testIndex: number, error: Error | null): void {
    const callbacks = this.#callbacksInvariant
    const isTold = error != null && !callbacks.isTestGivenUp(testIndex)
    callbacks.stopTest(testIndex)
    if (!isTold) {
      return
    }
    // The run waits for the end of the test only after the save of its variant
    if (callbacks.isSaving(testIndex)) {
      this.#errorsDuringSave.set(testIndex, error)
    } else {
      this.#onLaterError(INTERRUPTED_TEST, testIndex, error)
    }
  }

  /** Call before the abort of the run from outside */
  onAbort(reason: unknown): void {
    this.#abortReason = reason
    this.#runModel.onAbort()
    this.#callbacksInvariant.onAbort(reason)
  }

  /** Call when the run begins to save the args of a failed test. Returns the index of this test */
  onSaveStart(args: TestArgs): number {
    return this.#check(() => {
      const testIndex = this.#testIndexes.get(args)
      if (testIndex == null) {
        throw new Error(
          `[test][RunChecker] the run saves the args ${formatAny(args)}; expected: the same object as that of a test`,
        )
      }
      this.#callbacksInvariant.beginSave(testIndex)
      this.#logInvariant.onSaveStart(testIndex)
      this.#savesInvariant.onSaveStart(args)
      this.#runModel.onSaveStart(testIndex)
      return testIndex
    })
  }

  /**
   * Call when this save ends, with the variant that the store gives back, or with the error that it throws. If a later run
   * could not find the failed variant by this one, the run should tell it as an error of the save
   */
  onSaveEnd(
    { args, testIndex }: TestStartEvent<TestArgs>,
    { args: savedArgs, location }: SavedVariant<TestArgs>,
    error: Error | null,
  ): void {
    this.#check(() => {
      if (error) {
        this.#onLaterError('saveErrorVariants', testIndex, error)
      } else {
        this.#logInvariant.onSaveEnd(location)
        const argKeys = getArgKeysNotFoundAgain(
          this.#testCase,
          this.#variantIndexes[testIndex],
          args,
          savedArgs,
        )
        if (argKeys.length > 0) {
          const errorOfLibrary = new ErrorOfLibrary(
            `the variant is saved in ${location}, but later runs cannot repeat its test, because they will not find the values of these args again: ${argKeys.join(', ')}. `,
          )
          this.#onLaterError('saveErrorVariants', testIndex, errorOfLibrary)
        }
      }
      const errorOfTest = this.#errorsDuringSave.get(testIndex)
      if (errorOfTest) {
        this.#onLaterError(INTERRUPTED_TEST, testIndex, errorOfTest)
      }
      this.#endStep('save', testIndex)
    })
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
    // The result leaves out the tests of the saved variants, also if one of them has ended the run
    const iterations = this.#runModel.isReplay ? 0 : this.#iterations
    if (result != null && result.iterations !== iterations) {
      throw new Error(
        `[test][RunChecker] the run returns ${result.iterations} iterations; expected: ${iterations}`,
      )
    }
    // A run that an abort or an error ends does not come to the message about its end
    const isCompletedSkipped =
      this.#runModel.timeInterrupted != null ||
      this.#runModel.noTestsErrors.length > 0
    this.#logInvariant.onRunEnd(isCompletedSkipped, this.#timeLastEvent)
    this.#savesInvariant.onRunEnd(result, caughtError)
    const { leftTestsCount } = this.#callbacksInvariant
    this.#parallelInvariant.onRunEnd(isAborted, leftTestsCount)
    this.#testOptionsInvariant.onRunEnd(leftTestsCount)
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
   * Gives the tests that the run knows as running ones, in the order of their starts. The mock clock can run timers while a
   * sync test blocks the thread, which no platform does, so a message can come then too. The run knows such a test only if
   * its onStart has returned a promise, or if it is one of a saved variant
   */
  #getRunningTests(): RunningTest[] {
    const { runningTests } = this.#callbacksInvariant
    const isSyncTestKnown =
      this.#runModel.isReplay ||
      this.#testCase.callbackTypes.onStart === 'async'
    return isSyncTestKnown
      ? runningTests
      : runningTests.filter(o => o.testIndex !== this.#syncTest)
  }

  /** Adds the iterations of a passed test to the sums. Those of a repeat for the user in the debugger do not count */
  #countIterations(
    args: TestArgs,
    { iterationsSync, iterationsAsync }: TestIterations,
  ): void {
    if (this.#callbacksInvariant.isRepeat(args)) {
      return
    }
    this.#iterations += iterationsSync + iterationsAsync
    this.#iterationsAsync += iterationsAsync
  }

  /**
   * Call when the run has picked the args of the next test: in onStart, or in a run without it at the start of the test. A
   * repeat of a failed test for the user in the debugger gets the args of this test again
   */
  #onPick(args: TestArgs): void {
    deepFreezeJsonLike(args)
    this.#logInvariant.onPick()
    const testIndex = this.#variantIndexes.length
    let variantIndex: number
    if (this.#callbacksInvariant.isRepeat(args)) {
      this.#runModel.onRepeat()
      variantIndex = this.#variantIndexes[this.#testIndexes.get(args)!]
    } else {
      variantIndex = this.#runModel.onPick(args)
    }
    this.#variantIndexes.push(variantIndex)
    this.#testIndexes.set(args, testIndex)
    this.#errorController.onPick(testIndex, variantIndex)
  }

  /**
   * Call when a test itself fails, before it throws. canCount is false after an abort of the run, because the error does not
   * count then. That of a repeat for the user in the debugger never does
   */
  #failTest(event: TestErrorEvent<TestArgs>, canCount: boolean): void {
    const isRepeat = this.#callbacksInvariant.isRepeat(event.args)
    const save = canCount && !isRepeat ? this.#onVariantError(event) : null
    this.#callbacksInvariant.failTest(event, save)
    this.#endStep('test', event.testIndex)
  }

  /**
   * Call when a variant fails: by the error of its test, or by that of a callback around a test that has not failed itself.
   * Returns whether the run should save the variant now
   */
  #onVariantError(event: TestErrorEvent<TestArgs>): SaveExpectation {
    const { testIndex } = event
    const variantIndex = this.#variantIndexes[testIndex]
    this.#runModel.onVariantError(variantIndex, testIndex)
    this.#errorInvariant.onVariantError(event, variantIndex)
    this.#parallelInvariant.onVariantError()
    if (this.#runModel.isReplay) {
      this.#logInvariant.onSavedVariantError(
        this.#runModel.getSavedLocation(testIndex),
      )
    }
    return this.#savesInvariant.getExpectation(testIndex)
  }

  /**
   * Call when the save, a callback, or the test itself after its timeout throws after the error of the test. This error stays
   * beside that of the test
   */
  #onLaterError(name: string, testIndex: number, error: Error): void {
    this.#logInvariant.onStepError(name, testIndex, error)
    this.#errorInvariant.onLaterError(testIndex, error)
  }

  /** Call when a callback of a test ends, with the error that it throws, or null */
  #endCallback(
    name: Exclude<CallbackName, 'onModeChange'>,
    event: TestEndEvent<TestArgs>,
    error: Error | null,
  ): void {
    const { args, testIndex, result } = event
    if (error && (name === 'onStart' || result)) {
      // The test itself has not failed. After an abort of the run, and around a repeat for the user in the debugger, the error
      // is only logged. If it is unknown whether the run has aborted, the error can count
      this.#logInvariant.onStepError(name, testIndex, error)
      let save: SaveExpectation | null = null
      if (
        !this.#runModel.hasAborted &&
        !this.#callbacksInvariant.isRepeat(args)
      ) {
        save = this.#onVariantError({ error, args, testIndex })
        // No onError comes after such an error. The run gets it right after this check, so no abort can come before it
        this.#errorInvariant.onReported(testIndex)
      }
      this.#callbacksInvariant.failCallback(testIndex, error, save)
    } else if (error) {
      this.#onLaterError(name, testIndex, error)
    } else if (result) {
      // Only onEnd gets a result. The run counts the iterations of a test only when this callback throws nothing
      this.#countIterations(args, result)
    }
    this.#endStep(name, testIndex)
  }

  /** Call at the end of a step, after its error. When the run is done with a failed test, the error of this test can end it */
  #endStep(step: TestStep, testIndex: number): void {
    const callbacks = this.#callbacksInvariant
    const failedTest = callbacks.end(step, testIndex)
    if (failedTest != null) {
      this.#runModel.onVariantErrorEnd(failedTest)
      if (this.#runModel.doesErrorEndRun) {
        callbacks.onAbort(callbacks.getVariantError(failedTest))
      }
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
    this.#errorInvariant.onModeChangeError(error, doesEndRun)
    if (doesEndRun) {
      this.#hasModeChangeError = true
      this.#runModel.onModeChangeError()
      this.#callbacksInvariant.onAbort(error)
    }
  }

  /**
   * Makes a callback of the run, or nothing when the run should lack it. `end` gets the error that the callback throws, or
   * null. The end of an async callback comes with its promise
   */
  #createCallback<Event extends TestStartEvent<TestArgs> | ModeChangeEvent>(
    name: CallbackName,
    abortAtMoment: AbortAtMoment,
    begin: (event: Event) => void,
    end: (event: Event, error: Error | null) => void,
  ): undefined | ((event: Event) => PromiseOrValue<void>) {
    const type = this.#testCase.callbackTypes[name]
    if (type === 'none') {
      return undefined
    }

    const abortOrCreateError = (event: Event): Error | null => {
      // The count of the tests before onModeChange is the index of the test that comes after it
      const testIndex = 'testIndex' in event ? event.testIndex : event.tests
      abortAtMoment(testIndex, name)
      return name === 'onModeChange'
        ? this.#errorController.createModeChangeError()
        : this.#errorController.createError(name, testIndex)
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
    this.#timeLastEvent = this.#callController.clock.time.value()
    try {
      return func()
    } catch (err) {
      this.#checkError ??= err
      this.#callController.abort(err)
      throw err
    }
  }
}
