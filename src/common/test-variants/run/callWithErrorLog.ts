import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import {
  isPromiseLike,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { RunLogger } from '../log/RunLogger'

/**
 * Calls the callback with the event. An error of the callback goes on to the caller, as in a plain call, and is logged with
 * the event, because the user needs the event to repeat the error. But if the run has been aborted by then, the error is
 * only logged, because the abort can have caused it. The result is then true, and after a callback without an error false
 */
// eslint-disable-next-line sonarjs/function-return-type -- Without a promise of the callback, there is none here either, so that a sync test stays sync
export function callWithErrorLog<CallbackEvent>(
  callbackName: string,
  callback: (event: CallbackEvent) => PromiseLikeOrValue<void>,
  event: CallbackEvent,
  /** Aborts when the run is aborted */
  abortSignal: IAbortSignalFast,
  runLogger: Pick<RunLogger, 'logError'>,
): PromiseOrValue<boolean> {
  function onCallbackFail(error: unknown): true {
    runLogger.logError(`error in ${callbackName}`, event, error)
    if (!abortSignal.aborted) {
      throw error
    }
    return true
  }

  let promiseOrVoid: PromiseLikeOrValue<void>
  try {
    promiseOrVoid = callback(event)
  } catch (error) {
    return onCallbackFail(error)
  }
  return isPromiseLike(promiseOrVoid)
    ? promiseLikeToPromise(promiseOrVoid).then(() => false, onCallbackFail)
    : false
}
