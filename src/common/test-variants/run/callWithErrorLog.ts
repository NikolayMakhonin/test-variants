import {
  isPromiseLike,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { LogOptionsResolved } from '../log/logOptions'
import { throwWithLog } from './throwWithLog'

/**
 * Calls the callback with the event. An error of the callback goes on to the caller, as in a plain call,
 * and is logged with the event, because the user needs the event to repeat the error
 */
export function callWithErrorLog<CallbackEvent>(
  callbackName: string,
  callback: (event: CallbackEvent) => PromiseLikeOrValue<void>,
  event: CallbackEvent,
  logOptions: LogOptionsResolved,
): PromiseOrValue<void> {
  let promiseOrVoid: PromiseLikeOrValue<void>
  try {
    promiseOrVoid = callback(event)
  } catch (error) {
    return throwWithLog(`error in ${callbackName}`, event, error, logOptions)
  }

  return isPromiseLike(promiseOrVoid)
    ? promiseLikeToPromise(promiseOrVoid).then(null, (error: unknown) =>
        throwWithLog(`error in ${callbackName}`, event, error, logOptions),
      )
    : undefined
}
