import {
  isPromiseLike,
  type PromiseOrValue,
  type RequiredNonNullable,
} from '@flemist/simple-utils'
import type { TestVariantsLogOptions } from '../types'

/**
 * Calls the callback with the event. An error of the callback goes on to the caller, as in a plain call,
 * and is logged with the event, because the user needs the event to repeat the error
 */
export function callWithErrorLog<CallbackEvent>(
  callbackName: string,
  callback: (event: CallbackEvent) => PromiseOrValue<void>,
  event: CallbackEvent,
  logOptions: RequiredNonNullable<TestVariantsLogOptions>,
): PromiseOrValue<void> {
  let promiseOrVoid: PromiseOrValue<void>
  try {
    promiseOrVoid = callback(event)
  } catch (error) {
    return throwWithLog(callbackName, event, error, logOptions)
  }

  if (isPromiseLike(promiseOrVoid)) {
    return promiseOrVoid.then(null, error =>
      throwWithLog(callbackName, event, error, logOptions),
    )
  }
}

function throwWithLog(
  callbackName: string,
  event: unknown,
  error: unknown,
  logOptions: RequiredNonNullable<TestVariantsLogOptions>,
): never {
  if (logOptions.error) {
    logOptions.func(
      'error',
      `[test-variants] error in ${callbackName}: ${logOptions.format(event)}\n${logOptions.format(error)}`,
    )
  }
  throw error
}
