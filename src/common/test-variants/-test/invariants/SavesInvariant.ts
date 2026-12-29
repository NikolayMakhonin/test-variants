import { formatAny } from '@flemist/simple-utils'
import type { TestErrorEvent, TestVariantsResult } from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { RunModel } from '../RunModel'
import type { RunOptions, TestArgs } from '../types'

/**
 * Checks which args a run saves into its store: those of the error that ends it, or with findBestError those of each new
 * best error. The run never saves the args of a saved variant again
 */
export class SavesInvariant {
  private readonly _runModel: RunModel
  private readonly _hasStore: boolean
  private readonly _isParallel: boolean
  /** The args of the errors that the run can save, by the error */
  private readonly _errorArgs = new Map<unknown, TestArgs>()
  /** Those of these args that the run has not saved yet */
  private readonly _unsaved = new Set<TestArgs>()
  private _savedLast: TestArgs | null = null
  /** Whether a variant has failed, also a saved one */
  private _hasError = false

  constructor(runOptions: RunOptions, runModel: RunModel) {
    this._runModel = runModel
    this._hasStore = !!runOptions.saveErrorVariants
    this._isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call after the last callback of a failed test, with the error that the run should take for its variant */
  onError(
    { error, args }: TestErrorEvent<TestArgs>,
    variantIndex: number,
  ): void {
    // An error that does not limit the run is the best one only if it is the first. A parallel run handles the errors of one
    // moment in an unknown order, so there, each of them can be a new best one
    const canBeBest =
      this._isParallel ||
      !this._hasError ||
      this._runModel.isBestError(variantIndex)
    this._hasError = true
    if (this._hasStore && canBeBest && !this._runModel.isReplay) {
      this._errorArgs.set(error, args)
      this._unsaved.add(args)
    }
  }

  /** Call when the run begins to save the args */
  onSave(args: TestArgs): void {
    if (!this._unsaved.delete(args)) {
      throw new Error(
        `[test][SavesInvariant] the run saves ${formatAny(args)}; expected: one of ${formatAny([...this._unsaved])}`,
      )
    }
    this._savedLast = args
  }

  /** Call after the end of the run, with what it has returned or thrown */
  validateFinal(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    const error: unknown = result ? result.bestError?.error : caughtError
    // There are none when the run ends without an error, with that of a saved variant, or by an abort
    const args = this._errorArgs.get(error)
    const isLastWrong = args != null && args !== this._savedLast
    // A parallel run does not save an error that comes after a better one
    const isMissing = !this._isParallel && this._unsaved.size > 0
    if (isLastWrong || isMissing) {
      throw new Error(
        `[test][SavesInvariant] the run ends with ${formatAny(error)}; the args that it has saved last: ${formatAny(this._savedLast)}; the args that it could save and has not: ${formatAny([...this._unsaved])}`,
      )
    }
  }
}
