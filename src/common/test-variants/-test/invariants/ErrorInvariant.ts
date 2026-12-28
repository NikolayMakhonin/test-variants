import { type ClockMock, formatAny } from '@flemist/simple-utils'
import type {
  TestErrorEvent,
  TestVariantsResult,
  TestVariantsRunOptions,
} from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isShallowEqual } from '../helpers/isShallowEqual'
import type { RunModel } from '../RunModel'
import type { TestArgs } from '../types'

type VariantError = {
  /** The error of a failed test, or in place of it the error that a callback of the test throws */
  event: TestErrorEvent<TestArgs>
  /** The index of the variant */
  variantIndex: number
  /** When the last callback of the test has ended */
  time: number
}

/** Checks that a run with errors throws the best of them, or returns it with dontThrowIfError */
export class ErrorInvariant {
  private readonly _runOptions: TestVariantsRunOptions<TestArgs>
  private readonly _runModel: RunModel
  private readonly _clock: ClockMock
  private readonly _isParallel: boolean
  /** The errors of all failed tests, in the order in which the run gets them */
  private readonly _variantErrors: VariantError[] = []

  constructor(
    runOptions: TestVariantsRunOptions<TestArgs>,
    runModel: RunModel,
    clock: ClockMock,
  ) {
    this._runOptions = runOptions
    this._runModel = runModel
    this._clock = clock
    this._isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call after the last callback of a failed test, with the error that the run should take for its variant */
  onError(event: TestErrorEvent<TestArgs>, variantIndex: number): void {
    const time = this._clock.time.value()
    this._variantErrors.push({ event, variantIndex, time })
  }

  /**
   * Call after the end of the run. abortReason is the reason of an abort from outside, and modeChangeError the error that
   * onModeChange has thrown, if there was one
   */
  validateFinal(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
    abortReason: unknown,
    modeChangeError: Error | null,
  ): void {
    const bestErrors = this._getBestErrors()
    const bestError = result?.bestError
    const errorsToThrow = this._getErrorsToThrow(
      bestErrors,
      abortReason,
      modeChangeError,
    )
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
    bestErrors: TestErrorEvent<TestArgs>[],
    abortReason: unknown,
    modeChangeError: Error | null,
  ): unknown[] {
    const { findBestError } = this._runOptions
    const errors = bestErrors.map((o): unknown => o.error)
    if (modeChangeError) {
      // Without findBestError, a test of a parallel run can fail at the same moment and end the run first
      return findBestError ? [modeChangeError] : [modeChangeError, ...errors]
    }
    // Without findBestError, the run throws the first error of a variant, also that of a callback after the abort
    if (abortReason != null && (findBestError || errors.length === 0)) {
      return [abortReason]
    }
    return findBestError?.dontThrowIfError ? [] : errors
  }

  /** The errors that the run can end with. A parallel run handles the errors of one moment in an unknown order */
  private _getBestErrors(): TestErrorEvent<TestArgs>[] {
    const variantErrors = this._variantErrors
    const best = this._runOptions.findBestError
      ? variantErrors.filter(o => this._runModel.isBestError(o.variantIndex))
      : []
    let errors: VariantError[]
    if (best.length > 0) {
      // Without parallel, each of them is better than the one before it, or it comes from the same variant
      errors = this._isParallel ? best : best.slice(-1)
    } else {
      // The first error ends a run without findBestError. With it, the first one stays the best while none limits the run
      errors = this._isParallel
        ? variantErrors.filter(o => o.time === variantErrors[0].time)
        : variantErrors.slice(0, 1)
    }
    return errors.map(o => o.event)
  }
}
