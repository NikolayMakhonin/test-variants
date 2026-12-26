import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import type { IClock } from '@flemist/simple-utils'
import type { CallController } from '../helpers/CallController'

/**
 * Validates TestOptions passed to test function
 *
 * ## Applicability
 * Every test function call
 *
 * ## Invariants
 * - abortSignal exists and is not null
 * - clock matches expected instance
 * - abortSignal not aborted on first call
 * - abortSignal aborted after the end of the run, to stop everything that the tests left running
 *
 * ## Skipped Validations
 * - abortSignal identity (the run gives its tests a signal of its own)
 * - abortSignal.aborted state during execution (depends on errors and sequentialOnError)
 */
export class CallOptionsInvariant {
  private readonly _clock: IClock
  private readonly _callController: CallController
  private _lastAbortSignal: IAbortSignalFast | null = null

  constructor(clock: IClock, callController: CallController) {
    this._clock = clock
    this._callController = callController
  }

  /** Use inside test func */
  onCall(callOptions: {
    abortSignal?: IAbortSignalFast
    clock?: IClock
  }): void {
    if (callOptions.abortSignal == null) {
      throw new Error(`[test][CallOptionsInvariant] abortSignal == null`)
    }
    if (callOptions.clock !== this._clock) {
      throw new Error(`[test][CallOptionsInvariant] clock !== expected`)
    }

    const callCount = this._callController.callCount
    if (callCount === 1 && callOptions.abortSignal.aborted) {
      throw new Error(
        `[test][CallOptionsInvariant] abortSignal aborted on first call`,
      )
    }

    this._lastAbortSignal = callOptions.abortSignal
  }

  /** Run after test variants completion */
  validateFinal(): void {
    if (this._lastAbortSignal == null) {
      return
    }

    if (!this._lastAbortSignal.aborted) {
      throw new Error(
        `[test][CallOptionsInvariant] abortSignal not aborted after the end of the run`,
      )
    }
  }
}
