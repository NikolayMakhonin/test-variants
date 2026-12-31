import {
  isPromiseLike,
  type Obj,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { ModeChangeEvent } from '../types'
import type { RunContext } from './createRunContext'
import { getErrorLogger } from './getErrorLogger'

/**
 * Calls onModeChange with the mode that has the turn. If this gives a promise, the run should wait for it. An error of the
 * callback is logged and thrown. But after an abort of the run, it is only logged, because the abort can have caused it
 */
export function handleModeChange<Args extends Obj>(
  runContext: RunContext<Args>,
): PromiseOrValue<void> {
  const { options, variantsIterator, abortController, state } = runContext
  const { onModeChange } = options
  if (!onModeChange) {
    return undefined
  }
  const event: ModeChangeEvent = {
    mode: variantsIterator.mode,
    modeIndex: variantsIterator.modeIndex,
    // The iterator counts neither the replayed variants nor the repeats in the debugger
    tests: state.tests,
  }

  function onFail(error: unknown): void {
    getErrorLogger(runContext).logError('error in onModeChange', event, error)
    if (!abortController.signal.aborted) {
      throw error
    }
  }

  let promiseOrVoid: PromiseLikeOrValue<void>
  try {
    promiseOrVoid = onModeChange(event)
  } catch (error) {
    onFail(error)
    return undefined
  }
  return isPromiseLike(promiseOrVoid)
    ? promiseLikeToPromise(promiseOrVoid).catch(onFail)
    : undefined
}
