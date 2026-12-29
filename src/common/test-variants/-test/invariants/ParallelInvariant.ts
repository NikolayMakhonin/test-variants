import type { TestCase } from '../generators/generateTestCase'
import type { CallController } from '../helpers/CallController'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { RunOptions } from '../types'

/**
 * Checks how many tests run at the same time: never more than the option parallel allows, and as many when enough async
 * tests come. The saved variants are tested one at a time. After an error, only one test runs with sequentialOnError, and
 * still several without it. After the end of the run, nothing goes on
 */
export class ParallelInvariant {
  private readonly _callController: CallController
  private readonly _runOptions: RunOptions
  /** Whether the tests are async. With null, some of them are */
  private readonly _isAsync: boolean | null
  /** How many tests can run at the same time */
  private _parallelLimit = 1
  /** The count of the tests. It leaves out those of the saved variants, and those that begin when the run is over already */
  private _tests = 0
  /** The count of the saves that last now. Until its save ends, a failed test keeps its place among the parallel tests */
  private _currentSaves = 0
  /** The greatest count of tests and saves at the same time */
  private _maxConcurrent = 0
  /**
   * Whether as many async tests as allowed should run at the same time. While the run waits for the promise of
   * onModeChange, or of an onStart that then rejects, tests without a timer end, so the others can come too late for that.
   * While it waits for other events because of yieldInterval, every test can end
   */
  private readonly _isLimitExpected: boolean
  private readonly _sequentialOnError: boolean
  /** When the first test has failed */
  private _timeError: number | null = null
  /** Like _tests and _maxConcurrent, but only since the run has handled this error */
  private _testsAfterError = 0
  private _maxConcurrentAfterError = 0

  constructor(testCase: TestCase, callController: CallController) {
    const { isAsync, testDurations, errorSteps, callbackTypes, runOptions } =
      testCase
    const { parallel } = runOptions
    this._callController = callController
    this._runOptions = runOptions
    this._isAsync = isAsync
    const canWaitForEvents = !!(runOptions.yieldInterval ?? true)
    const canWaitForCallback =
      callbackTypes.onModeChange === 'async' ||
      (callbackTypes.onStart === 'async' && errorSteps.includes('onStart'))
    this._isLimitExpected =
      !canWaitForEvents &&
      (!canWaitForCallback || testDurations.every(o => o > 0))
    this._sequentialOnError =
      typeof parallel === 'object' && !!parallel?.sequentialOnError
  }

  /** Call before the first mode begins. Until then, the run tests its saved variants one at a time */
  onReplayEnd(): void {
    this._parallelLimit = getParallelLimit(this._runOptions.parallel)
    this._tests = 0
    if (this._timeError != null) {
      // The run has handled the error of a saved variant already, so every test from now on comes after it
      this._timeError = -Infinity
    }
  }

  /**
   * Call at the start of a test, after callController has counted it. isRunInterrupted says whether an abort or an error has
   * ended the run before, while the test waited for the promise of its onStart
   */
  onTest(isRunInterrupted: boolean): void {
    const { currentConcurrent } = this._callController
    const isAfterError = this._isAfterError()
    const limit =
      isAfterError && this._sequentialOnError ? 1 : this._parallelLimit
    if (currentConcurrent > limit) {
      throw new Error(
        `[test][ParallelInvariant] ${currentConcurrent} tests run at the same time; expected at most: ${limit}`,
      )
    }
    if (isRunInterrupted) {
      // The abort can have ended the tests that ran beside this one
      return
    }
    this._tests++
    if (isAfterError) {
      this._testsAfterError++
    }
    this._updateMaximum()
  }

  /** Call when the run begins to save the variant of a failed test */
  onSaveStart(): void {
    this._currentSaves++
    this._updateMaximum()
  }

  /** Call when the save ends */
  onSaveEnd(): void {
    this._currentSaves--
  }

  /** Call when a test fails, before it throws */
  onError(): void {
    this._timeError ??= this._callController.clock.time.value()
  }

  /** Call after the end of the run. isAborted says whether an abort from outside or an error of onModeChange has ended it */
  validateFinal(isAborted: boolean): void {
    const { currentConcurrent } = this._callController
    if (currentConcurrent !== 0 || this._currentSaves !== 0) {
      throw new Error(
        `[test][ParallelInvariant] ${currentConcurrent} tests and ${this._currentSaves} saves still go on after the end of the run`,
      )
    }
    // Such an end can come before the run has filled its slots
    if (
      this._isAsync &&
      this._parallelLimit > 1 &&
      this._isLimitExpected &&
      !isAborted
    ) {
      this._checkIsParallel()
    }
  }

  /** Whether the run has handled an error. It does so a little later than the test throws it, but before the clock moves */
  private _isAfterError(): boolean {
    return (
      this._timeError != null &&
      this._callController.clock.time.value() > this._timeError
    )
  }

  private _updateMaximum(): void {
    const concurrent =
      this._callController.currentConcurrent + this._currentSaves
    this._maxConcurrent = Math.max(this._maxConcurrent, concurrent)
    if (this._isAfterError()) {
      this._maxConcurrentAfterError = Math.max(
        this._maxConcurrentAfterError,
        concurrent,
      )
    }
  }

  /** Checks that async tests really ran at the same time */
  private _checkIsParallel(): void {
    // With sequentialOnError, an error can come before the run has reached its limit
    const isSwitched = this._sequentialOnError && this._timeError != null
    const expected = Math.min(this._parallelLimit, this._tests)
    if (!isSwitched && this._maxConcurrent < expected) {
      throw new Error(
        `[test][ParallelInvariant] at most ${this._maxConcurrent} of ${this._tests} tests ran at the same time; expected: ${expected}`,
      )
    }
    // The run fills all its free slots at once, so only its last test can run alone
    if (
      !this._sequentialOnError &&
      this._testsAfterError > 1 &&
      this._maxConcurrentAfterError === 1
    ) {
      throw new Error(
        `[test][ParallelInvariant] ${this._testsAfterError} tests ran one at a time after an error, without sequentialOnError`,
      )
    }
  }
}
