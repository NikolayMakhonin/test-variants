import { formatAny } from '@flemist/simple-utils'
import { TestVariantsError } from '../../TestVariantsError'
import type { TestErrorEvent, TestVariantsResult } from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { RunModel } from '../RunModel'
import type { RunOptions, TestArgs } from '../types'

/**
 * Checks which args a run saves into its store: those of the error that ends it, or with findBestError those of each new
 * best error. The run never saves the args of a saved variant again
 */
export class SavesInvariant {
  readonly #runModel: RunModel
  readonly #hasStore: boolean
  readonly #isParallel: boolean
  /** The args of the errors that the run can save, by the error */
  readonly #errorArgs = new Map<unknown, TestArgs>()
  /** Those of these args that the run has not saved yet */
  readonly #unsaved = new Set<TestArgs>()
  #savedLast: TestArgs | null = null
  /** Whether a variant has failed, also a saved one */
  #hasError = false

  constructor(runOptions: RunOptions, runModel: RunModel) {
    this.#runModel = runModel
    this.#hasStore = !!runOptions.saveErrorVariants
    this.#isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call after the last callback of a failed test, with the error that the run should take for its variant */
  onError(
    { error, args }: TestErrorEvent<TestArgs>,
    variantIndex: number,
  ): void {
    // An error that does not limit the run is the best one only if it is the first. A parallel run handles the errors of one
    // moment in an unknown order, so there, each of them can be a new best one
    const canBeBest =
      this.#isParallel ||
      !this.#hasError ||
      this.#runModel.isBestError(variantIndex)
    this.#hasError = true
    if (this.#hasStore && canBeBest && !this.#runModel.isReplay) {
      this.#errorArgs.set(error, args)
      this.#unsaved.add(args)
    }
  }

  /** Call when the run begins to save the args */
  onSaveStart(args: TestArgs): void {
    if (!this.#unsaved.delete(args)) {
      throw new Error(
        `[test][SavesInvariant] the run saves ${formatAny(args)}; expected: one of ${formatAny([...this.#unsaved])}`,
      )
    }
    this.#savedLast = args
  }

  /** Call after the end of the run, with what it has returned or thrown */
  onRunEnd(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    const runError: unknown = result ? result.bestError : caughtError
    // The error of a failed test is the cause of what the run throws or returns for it
    const error: unknown =
      runError instanceof TestVariantsError ? runError.cause : runError
    // There are none when the run ends without an error, with that of a saved variant, or by an abort
    const args = this.#errorArgs.get(error)
    const isLastWrong = args != null && args !== this.#savedLast
    // A parallel run does not save an error that comes after a better one
    const isMissing = !this.#isParallel && this.#unsaved.size > 0
    if (isLastWrong || isMissing) {
      throw new Error(
        `[test][SavesInvariant] the run ends with ${formatAny(error)}; the args that it has saved last: ${formatAny(this.#savedLast)}; the args that it could save and has not: ${formatAny([...this.#unsaved])}`,
      )
    }
  }
}
