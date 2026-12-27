import { formatAny } from '@flemist/simple-utils'
import type {
  ErrorEvent,
  TestVariantsResult,
  TestVariantsRunOptions,
} from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isShallowEqual } from '../helpers/isShallowEqual'
import type { RunModel } from '../RunModel'
import type { TestArgs } from '../types'

type ReportedError = {
  event: ErrorEvent<TestArgs>
  variantIndex: number
}

/** Checks that a run with errors throws the best of them, or returns it with dontThrowIfError */
export class ErrorInvariant {
  private readonly _runOptions: TestVariantsRunOptions<TestArgs>
  private readonly _runModel: RunModel
  private readonly _isParallel: boolean
  /** What onError has got, with the index of the failed variant */
  private readonly _reported: ReportedError[] = []

  constructor(
    runOptions: TestVariantsRunOptions<TestArgs>,
    runModel: RunModel,
  ) {
    this._runOptions = runOptions
    this._runModel = runModel
    this._isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  get reportedCount(): number {
    return this._reported.length
  }

  onError(event: ErrorEvent<TestArgs>, variantIndex: number): void {
    this._reported.push({ event, variantIndex })
  }

  /** Call after the end of the run. abortReason is the reason of an abort from outside, if there was one */
  validateFinal(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
    abortReason: unknown,
  ): void {
    const bestErrors = this._getBestErrors()
    const bestError = result?.bestError
    const errorsToThrow = this._getErrorsToThrow(bestErrors, abortReason)
    const isExpected =
      errorsToThrow.length > 0
        ? errorsToThrow.includes(caughtError)
        : caughtError == null &&
          (bestError
            ? bestErrors.some(o => isShallowEqual(o, bestError))
            : bestErrors.length === 0)
    if (!isExpected) {
      throw new Error(
        `[test][ErrorInvariant] the run throws ${formatAny(caughtError)} and returns ${formatAny(bestError)}; expected to throw one of ${formatAny(errorsToThrow)}, or to return one of ${formatAny(bestErrors)}`,
      )
    }
  }

  /** The errors one of which the run should throw. When there are none, the run should throw nothing */
  private _getErrorsToThrow(
    bestErrors: ErrorEvent<TestArgs>[],
    abortReason: unknown,
  ): unknown[] {
    const { findBestError } = this._runOptions
    const errors = bestErrors.map((o): unknown => o.error)
    if (abortReason != null) {
      // Without findBestError, the error of a test can have ended the run before the abort
      return findBestError ? [abortReason] : [abortReason, ...errors]
    }
    return findBestError?.dontThrowIfError ? [] : errors
  }

  /** The errors that the run can end with */
  private _getBestErrors(): ErrorEvent<TestArgs>[] {
    const { findBestError } = this._runOptions
    // Without parallel, each error is better than the one before it, or it comes from the same variant. A parallel run
    // handles errors in an unknown order, and without findBestError it ends with the first one that it handles
    const errors = this._isParallel
      ? this._reported.filter(
          o => !findBestError || this._runModel.isBestError(o.variantIndex),
        )
      : this._reported.slice(-1)
    return errors.map(o => o.event)
  }
}
