import type { Random } from '@flemist/simple-utils'
import type { StressTestArgs } from '../types'
import { generateBoolean } from './primitives'

export type CallbackName = 'onStart' | 'onEnd' | 'onError' | 'onModeChange'

/** Whether a run lacks the callback, has one that returns nothing, or has one that returns a promise */
export type CallbackType = 'none' | 'sync' | 'async'

export type CallbackTypes = Record<CallbackName, CallbackType>

/** Picks the type of each callback. A run never lacks onError and onModeChange, because its checks need them */
export function generateCallbackTypes(
  rnd: Random,
  options: StressTestArgs,
): CallbackTypes {
  function generateType(): CallbackType {
    return generateBoolean(rnd, options.asyncCallbacks) ? 'async' : 'sync'
  }

  return {
    onStart: generateBoolean(rnd, options.withOnStart)
      ? generateType()
      : 'none',
    onEnd: generateBoolean(rnd, options.withOnEnd) ? generateType() : 'none',
    onError: generateType(),
    onModeChange: generateType(),
  }
}
