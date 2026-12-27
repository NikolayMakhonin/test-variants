import { type ClockMock, formatAny } from '@flemist/simple-utils'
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
  /** The index of the failed variant */
  variantIndex: number
  /** When onError has got the event */
  time: number
}

/** Checks that a run with errors throws the best of them, or returns it with dontThrowIfError */
export class ErrorInvariant {
  private readonly _runOptions: TestVariantsRunOptions<TestArgs>
  private readonly _runModel: RunModel
  private readonly _clock: ClockMock
  private readonly _isParallel: boolean
  /** What onError has got, in the order of the calls */
  private readonly _reported: ReportedError[] = []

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

  onError(event: ErrorEvent<TestArgs>, variantIndex: number): void {
    const time = this._clock.time.value()
    this._reported.push({ event, variantIndex, time })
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

  /** The errors that the run can end with. A parallel run handles the errors of one moment in an unknown order */
  private _getBestErrors(): ErrorEvent<TestArgs>[] {
    const reported = this._reported
    const best = this._runOptions.findBestError
      ? reported.filter(o => this._runModel.isBestError(o.variantIndex))
      : []
    let errors: ReportedError[]
    if (best.length > 0) {
      // Without parallel, each of them is better than the one before it, or it comes from the same variant
      errors = this._isParallel ? best : best.slice(-1)
    } else {
      // The first error ends a run without findBestError. With it, the first one stays the best while none limits the run
      errors = this._isParallel
        ? reported.filter(o => o.time === reported[0].time)
        : reported.slice(0, 1)
    }
    return errors.map(o => o.event)
  }
}
