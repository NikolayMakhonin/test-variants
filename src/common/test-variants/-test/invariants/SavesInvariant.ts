import { formatAny } from '@flemist/simple-utils'
import { TestVariantsError } from '../../TestVariantsError'
import type { TestVariantsResult } from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { RunModel } from '../RunModel'
import type { RunOptions, TestArgs } from '../types'

/**
 * Whether the run saves the variant of an error right after this error. A parallel run handles the errors of one moment in an
 * unknown order, and saves only some of them, so 'maybe' says that both are right
 */
export type SaveExpectation = 'yes' | 'maybe' | 'no'

/**
 * Tells which variants a run should save into its store: that of the error that ends it, or with findBestError that of each
 * new best error, but never a saved variant again. At the end of the run, checks that it has saved the variant of its error
 * last
 */
export class SavesInvariant {
  readonly #runOptions: RunOptions
  readonly #runModel: RunModel
  readonly #isParallel: boolean
  #savedLast: TestArgs | null = null
  #savesCount = 0

  constructor(runOptions: RunOptions, runModel: RunModel) {
    this.#runOptions = runOptions
    this.#runModel = runModel
    this.#isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call when a variant has failed, after the model has got its error. `tests` is the index of the failed test */
  getExpectation(variantIndex: number, tests: number): SaveExpectation {
    const runModel = this.#runModel
    if (
      !this.#runOptions.saveErrorVariants ||
      runModel.isReplay ||
      !runModel.canErrorCount(variantIndex, tests)
    ) {
      return 'no'
    }
    // If it is unknown whether the run has aborted, it is also unknown whether the error counts
    return this.#isParallel || runModel.hasAborted == null ? 'maybe' : 'yes'
  }

  /** Call when the run begins to save the args */
  onSaveStart(args: TestArgs): void {
    this.#savedLast = args
    this.#savesCount++
  }

  /** Call after the end of the run, with what it has returned or thrown */
  onRunEnd(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    const error: unknown = result ? result.bestError : caughtError
    const { saveErrorVariants, findBestError } = this.#runOptions
    if (
      !saveErrorVariants ||
      !(error instanceof TestVariantsError) ||
      this.#runModel.isReplayTest(error.tests)
    ) {
      return
    }
    // Without findBestError, only the error that ends the run gets a save
    const isCountWrong = !findBestError && this.#savesCount !== 1
    if (error.args !== this.#savedLast || isCountWrong) {
      throw new Error(
        `[test][SavesInvariant] the run ends with the error of the args ${formatAny(error.args)}; the args that it has saved last: ${formatAny(this.#savedLast)}; the count of its saves: ${this.#savesCount}`,
      )
    }
  }
}
