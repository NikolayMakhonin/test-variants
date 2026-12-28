import type { TestCase } from '../generators/generateTestCase'
import type { CallController } from '../helpers/CallController'
import { getParallelLimit } from '../helpers/getParallelLimit'

/**
 * Checks how many tests run at the same time: never more than the option parallel allows, and as many when enough async
 * tests come. After an error, only one with sequentialOnError, and still several without it. After the end of the run,
 * none
 */
export class ParallelInvariant {
  private readonly _callController: CallController
  /** Whether the tests are async. With null, some of them are */
  private readonly _isAsync: boolean | null
  private readonly _parallelLimit: number
  /**
   * Whether as many async tests as allowed should run at the same time. While the run waits for the promise of
   * onModeChange, or of an onStart that then rejects, tests without a timer end, so the others can come too late for that.
   * The options GC_... make the run wait for other events, and then every test can end
   */
  private readonly _isLimitExpected: boolean
  private readonly _sequentialOnError: boolean
  /** When the first test has failed */
  private _timeError: number | null = null
  /** The count of the tests that began after the run had handled this error, and how many of them ran at the same time */
  private _testsAfterError = 0
  private _maxConcurrentAfterError = 0

  constructor(testCase: TestCase, callController: CallController) {
    const { isAsync, testDurations, errorSteps, callbackTypes, runOptions } =
      testCase
    const { parallel } = runOptions
    this._callController = callController
    this._isAsync = isAsync
    const canWaitForEvents = [
      runOptions.GC_Iterations,
      runOptions.GC_IterationsAsync,
      runOptions.GC_Interval,
    ].some(o => o !== 0)
    const canWaitForCallback =
      callbackTypes.onModeChange === 'async' ||
      (callbackTypes.onStart === 'async' && errorSteps.includes('onStart'))
    this._isLimitExpected =
      !canWaitForEvents &&
      (!canWaitForCallback || testDurations.every(o => o > 0))
    this._parallelLimit = getParallelLimit(parallel)
    this._sequentialOnError =
      typeof parallel === 'object' && !!parallel?.sequentialOnError
  }

  /** Call at the start of a test, after callController has counted it */
  onTest(): void {
    const { currentConcurrent, clock } = this._callController
    // The run handles an error a little later than the test throws it, but before the clock moves
    const isAfterError =
      this._timeError != null && clock.time.value() > this._timeError
    const limit =
      isAfterError && this._sequentialOnError ? 1 : this._parallelLimit
    if (currentConcurrent > limit) {
      throw new Error(
        `[test][ParallelInvariant] ${currentConcurrent} tests run at the same time; expected at most: ${limit}`,
      )
    }
    if (isAfterError) {
      this._testsAfterError++
      this._maxConcurrentAfterError = Math.max(
        this._maxConcurrentAfterError,
        currentConcurrent,
      )
    }
  }

  /** Call when a test fails, before it throws */
  onError(): void {
    this._timeError ??= this._callController.clock.time.value()
  }

  /** Call after the end of the run. isAborted says whether an abort from outside or an error of onModeChange has ended it */
  validateFinal(isAborted: boolean): void {
    const { currentConcurrent } = this._callController
    if (currentConcurrent !== 0) {
      throw new Error(
        `[test][ParallelInvariant] ${currentConcurrent} tests still run after the end of the run`,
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

  /** Checks that async tests really ran at the same time */
  private _checkIsParallel(): void {
    const { callCount, maxConcurrent } = this._callController
    // With sequentialOnError, an error can come before the run has reached its limit
    const isSwitched = this._sequentialOnError && this._timeError != null
    if (
      !isSwitched &&
      callCount >= this._parallelLimit &&
      maxConcurrent !== this._parallelLimit
    ) {
      throw new Error(
        `[test][ParallelInvariant] at most ${maxConcurrent} of ${callCount} tests ran at the same time; expected: ${this._parallelLimit}`,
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
