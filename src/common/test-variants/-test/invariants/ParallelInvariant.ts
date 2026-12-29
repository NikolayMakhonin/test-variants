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
  /**
   * The count of the tests that have started. It leaves out those of the saved variants, and those that start when the run
   * is over already
   */
  #tests = 0
  /** The count of the saves that last now. Until its save ends, a failed test keeps its place among the parallel tests */
  #currentSaves = 0
  /** The greatest count of tests and saves at the same time. A test counts from its pick to the end of its last callback */
  #maxConcurrent = 0
  /**
   * Whether as many async tests as allowed should run at the same time. This is not so if tests can end while the run
   * waits, because the others then come too late. While it waits for other events because of yieldInterval, every test can
   * end. While it waits for onModeChange, tests without a timer can, and if the callbacks last, all of them
   */
  readonly #isLimitExpected: boolean
  readonly #sequentialOnError: boolean
  /** When the first test has failed */
  #timeError: number | null = null
  /** The indexes of the tests that the run has picked after this moment */
  readonly #pickedAfterError = new Set<number>()
  /** Like #tests and #maxConcurrent, but only for these tests */
  #testsAfterError = 0
  #maxConcurrentAfterError = 0

  constructor(testCase: TestCase, callController: CallController) {
    const {
      isAsync,
      testDurations,
      callbackTypes,
      callbackDurations,
      runOptions,
    } = testCase
    const { parallel } = runOptions
    this.#callController = callController
    this.#runOptions = runOptions
    this.#isAsync = isAsync
    const canWaitForEvents = !!(runOptions.yieldInterval ?? true)
    const canEndInModeChange =
      callbackTypes.onModeChange === 'async' &&
      (testDurations.includes(0) || callbackDurations.some(o => o > 0))
    this.#isLimitExpected = !canWaitForEvents && !canEndInModeChange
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
   * Call when the run has picked the variant of a test. `tests` is the index of the test, and activeCount the count of the
   * tests that have begun and whose last callback has not ended yet, with this one
   */
  onPick(tests: number, activeCount: number): void {
    const isAfterError = this.#isAfterError()
    const limit =
      isAfterError && this.#sequentialOnError ? 1 : this.#parallelLimit
    const concurrent = activeCount + this.#currentSaves
    if (concurrent > limit) {
      throw new Error(
        `[test][ParallelInvariant] ${concurrent} tests and saves go on at the same time; expected at most: ${limit}`,
      )
    }
    this.#maxConcurrent = Math.max(this.#maxConcurrent, concurrent)
    if (isAfterError) {
      this.#pickedAfterError.add(tests)
      this.#maxConcurrentAfterError = Math.max(
        this.#maxConcurrentAfterError,
        concurrent,
      )
    }
  }

  /**
   * Call at the start of a test, which does not come if its onStart throws. isRunInterrupted says whether an error has ended
   * the run while onStart lasted. The test still starts then if the run has not handled the error yet
   */
  onTestStart(tests: number, isRunInterrupted: boolean): void {
    if (isRunInterrupted) {
      return
    }
    this.#tests++
    if (this.#pickedAfterError.has(tests)) {
      this.#testsAfterError++
    }
  }

  /** Call when the run begins to save the variant of a failed test */
  onSaveStart(): void {
    this.#currentSaves++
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
