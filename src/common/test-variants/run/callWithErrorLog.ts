import {
  isPromiseLike,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { RunLogger } from '../log/RunLogger'

/**
 * Calls the callback with the event. An error of the callback goes on to the caller, as in a plain call,
 * and is logged with the event, because the user needs the event to repeat the error
 */
export function callWithErrorLog<CallbackEvent>(
  callbackName: string,
  callback: (event: CallbackEvent) => PromiseLikeOrValue<void>,
  event: CallbackEvent,
  runLogger: Pick<RunLogger, 'logError'>,
): PromiseOrValue<void> {
  let promiseOrVoid: PromiseLikeOrValue<void>
  try {
    promiseOrVoid = callback(event)
  } catch (error) {
    runLogger.logError(`error in ${callbackName}`, event, error)
    throw error
  }

  return isPromiseLike(promiseOrVoid)
    ? promiseLikeToPromise(promiseOrVoid).then(null, (error: unknown) => {
        runLogger.logError(`error in ${callbackName}`, event, error)
        throw error
      })
    : undefined
}
