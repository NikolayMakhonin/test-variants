import type { IAbortControllerFast } from '@flemist/abort-controller-fast'
import type { RunLogger } from '../log/RunLogger'

/**
 * Like `abortController.abort(reason)`, but an error that a subscriber of the signal throws goes into the log, not to the
 * caller. The subscribers are code of the tests, for example one that closes a connection. After an abort, the run still has
 * work to do, such as the save of a failed variant, and their errors should not keep it from that
 */
export function abortWithErrorLog(
  abortController: IAbortControllerFast,
  reason: unknown,
  runLogger: Pick<RunLogger, 'logError'>,
): void {
  try {
    abortController.abort(reason)
  } catch (error) {
    runLogger.logError(
      'error in a subscriber of abortSignal, reason of the abort',
      reason,
      error,
    )
  }
}
