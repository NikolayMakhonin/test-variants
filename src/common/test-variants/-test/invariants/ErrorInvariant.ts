import { formatAny } from '@flemist/simple-utils'
import type {
  ErrorEvent,
  TestVariantsResult,
  TestVariantsRunOptions,
} from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { TestArgs } from '../types'

/**
 * Checks that onError gets every error of the tests once, and that the run throws the best error, or returns it with
 * dontThrowIfError
 */
export class ErrorInvariant {
  private readonly _runOptions: TestVariantsRunOptions<TestArgs>
  private readonly _isParallel: boolean
  /** The errors that the tests have thrown */
  private readonly _thrown: ErrorEvent<TestArgs>[] = []
  /** Those of them that onError has got */
  private readonly _reported: ErrorEvent<TestArgs>[] = []

  constructor(runOptions: TestVariantsRunOptions<TestArgs>) {
    this._runOptions = runOptions
    this._isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  get reportedCount(): number {
    return this._reported.length
  }

  /** Call before the test throws the error. The event is what onError should get */
  onThrow(event: ErrorEvent<TestArgs>): void {
    this._thrown.push(event)
  }

  onError(event: ErrorEvent<TestArgs>): void {
    const isThrown = this._thrown.some(o => isEventEqual(o, event))
    const isRepeated = this._reported.some(o => isEventEqual(o, event))
    if (!isThrown || isRepeated) {
      throw new Error(
        `[test][ErrorInvariant] onError gets ${formatAny(event)}; thrown: ${formatAny(this._thrown)}; reported before: ${formatAny(this._reported)}`,
      )
    }
    this._reported.push(event)
  }

  /** Call after the end of the run */
  validateFinal(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    this._checkReported()
    this._checkResult(result, caughtError)
  }

  private _checkReported(): void {
    // Without findBestError, the first error ends a parallel run, which drops the errors of the tests that still run
    const canDropErrors =
      this._isParallel &&
      !this._runOptions.findBestError &&
      this._reported.length > 0
    if (this._reported.length < this._thrown.length && !canDropErrors) {
      throw new Error(
        `[test][ErrorInvariant] onError has got ${formatAny(this._reported)}; thrown: ${formatAny(this._thrown)}`,
      )
    }
  }

  private _checkResult(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
  ): void {
    // All errors come from one variant, so none of them is better than another. The run keeps the last one that it
    // handles, and in a parallel run this order is unknown
    const bestErrors = this._isParallel
      ? this._reported
      : this._reported.slice(-1)
    const bestError = result?.bestError
    const shouldThrow =
      bestErrors.length > 0 && !this._runOptions.findBestError?.dontThrowIfError
    const isExpected = shouldThrow
      ? bestErrors.some(o => o.error === caughtError)
      : caughtError == null &&
        (bestError
          ? bestErrors.some(o => isEventEqual(o, bestError))
          : bestErrors.length === 0)
    if (!isExpected) {
      throw new Error(
        `[test][ErrorInvariant] the run throws ${formatAny(caughtError)} and returns ${formatAny(bestError)}; expected to ${shouldThrow ? 'throw' : 'return'} the best of ${formatAny(this._reported)}`,
      )
    }
  }
}

function isEventEqual(
  a: ErrorEvent<TestArgs>,
  b: ErrorEvent<TestArgs>,
): boolean {
  return a.error === b.error && a.args === b.args && a.tests === b.tests
}
