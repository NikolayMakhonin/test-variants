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
  readonly #callController: CallController
  readonly #runOptions: RunOptions
  /** Whether the tests are async. With null, some of them are */
  readonly #isAsync: boolean | null
  /** How many tests can run at the same time */
  #parallelLimit = 1
  /** The count of the tests. It leaves out those of the saved variants, and those that begin when the run is over already */
  #tests = 0
  /** The count of the saves that last now. Until its save ends, a failed test keeps its place among the parallel tests */
  #currentSaves = 0
  /** The greatest count of tests and saves at the same time */
  #maxConcurrent = 0
  /**
   * Whether as many async tests as allowed should run at the same time. While the run waits for the promise of
   * onModeChange, or of an onStart that then rejects, tests without a timer end, so the others can come too late for that.
   * While it waits for other events because of yieldInterval, every test can end
   */
  readonly #isLimitExpected: boolean
  readonly #sequentialOnError: boolean
  /** When the first test has failed */
  #timeError: number | null = null
  /** Like #tests and #maxConcurrent, but only since the run has handled this error */
  #testsAfterError = 0
  #maxConcurrentAfterError = 0

  constructor(testCase: TestCase, callController: CallController) {
    const { isAsync, testDurations, errorSteps, callbackTypes, runOptions } =
      testCase
    const { parallel } = runOptions
    this.#callController = callController
    this.#runOptions = runOptions
    this.#isAsync = isAsync
    const canWaitForEvents = !!(runOptions.yieldInterval ?? true)
    const canWaitForCallback =
      callbackTypes.onModeChange === 'async' ||
      (callbackTypes.onStart === 'async' && errorSteps.includes('onStart'))
    this.#isLimitExpected =
      !canWaitForEvents &&
      (!canWaitForCallback || testDurations.every(o => o > 0))
    this.#sequentialOnError =
      typeof parallel === 'object' && !!parallel?.sequentialOnError
  }

  /** Call before the first mode begins. Until then, the run tests its saved variants one at a time */
  onReplayEnd(): void {
    this.#parallelLimit = getParallelLimit(this.#runOptions.parallel)
    this.#tests = 0
    if (this.#timeError != null) {
      // The run has handled the error of a saved variant already, so every test from now on comes after it
      this.#timeError = -Infinity
    }
  }

  /**
   * Call at the start of a test, after callController has counted it. isRunInterrupted says whether an abort or an error has
   * ended the run before, while the test waited for the promise of its onStart
   */
  onTestStart(isRunInterrupted: boolean): void {
    const { currentConcurrent } = this.#callController
    const isAfterError = this.#isAfterError()
    const limit =
      isAfterError && this.#sequentialOnError ? 1 : this.#parallelLimit
    if (currentConcurrent > limit) {
      throw new Error(
        `[test][ParallelInvariant] ${currentConcurrent} tests run at the same time; expected at most: ${limit}`,
      )
    }
    if (isRunInterrupted) {
      // The abort can have ended the tests that ran beside this one
      return
    }
    this.#tests++
    if (isAfterError) {
      this.#testsAfterError++
    }
    this.#updateMaxConcurrent()
  }

  /** Call when the run begins to save the variant of a failed test */
  onSaveStart(): void {
    this.#currentSaves++
    this.#updateMaxConcurrent()
  }

  /** Call when the save ends */
  onSaveEnd(): void {
    this.#currentSaves--
  }

  /** Call when a test fails, before it throws */
  onVariantError(): void {
    this.#timeError ??= this.#callController.clock.time.value()
  }

  /** Call after the end of the run. isAborted says whether an abort from outside or an error of onModeChange has ended it */
  onRunEnd(isAborted: boolean): void {
    const { currentConcurrent } = this.#callController
    if (currentConcurrent !== 0 || this.#currentSaves !== 0) {
      throw new Error(
        `[test][ParallelInvariant] ${currentConcurrent} tests and ${this.#currentSaves} saves still go on after the end of the run`,
      )
    }
    // Such an end can come before the run has filled its slots
    if (
      this.#isAsync &&
      this.#parallelLimit > 1 &&
      this.#isLimitExpected &&
      !isAborted
    ) {
      this.#checkIsParallel()
    }
  }

  /** Whether the run has handled an error. It does so a little later than the test throws it, but before the clock moves */
  #isAfterError(): boolean {
    return (
      this.#timeError != null &&
      this.#callController.clock.time.value() > this.#timeError
    )
  }

  #updateMaxConcurrent(): void {
    const concurrent =
      this.#callController.currentConcurrent + this.#currentSaves
    this.#maxConcurrent = Math.max(this.#maxConcurrent, concurrent)
    if (this.#isAfterError()) {
      this.#maxConcurrentAfterError = Math.max(
        this.#maxConcurrentAfterError,
        concurrent,
      )
    }
  }

  /** Checks that async tests really ran at the same time */
  #checkIsParallel(): void {
    // With sequentialOnError, an error can come before the run has reached its limit
    const isSwitched = this.#sequentialOnError && this.#timeError != null
    const expected = Math.min(this.#parallelLimit, this.#tests)
    if (!isSwitched && this.#maxConcurrent < expected) {
      throw new Error(
        `[test][ParallelInvariant] at most ${this.#maxConcurrent} of ${this.#tests} tests ran at the same time; expected: ${expected}`,
      )
    }
    // The run fills all its free slots at once, so only its last test can run alone
    if (
      !this.#sequentialOnError &&
      this.#testsAfterError > 1 &&
      this.#maxConcurrentAfterError === 1
    ) {
      throw new Error(
        `[test][ParallelInvariant] ${this.#testsAfterError} tests ran one at a time after an error, without sequentialOnError`,
      )
    }
  }
}
