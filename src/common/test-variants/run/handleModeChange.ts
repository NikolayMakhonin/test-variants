import type { Obj, PromiseOrValue } from '@flemist/simple-utils'
import type { ModeChangeEvent } from '../types'
import { callWithErrorLog } from './callWithErrorLog'
import type { RunContext } from './createRunContext'

/** Calls onModeChange with the mode that has the turn. If this gives a promise, the run should wait for it */
export function handleModeChange<Args extends Obj>(
  runContext: RunContext<Args>,
): PromiseOrValue<unknown> {
  const { options, variantsIterator, abortController, state, runLogger } =
    runContext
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
  return callWithErrorLog(
    'onModeChange',
    onModeChange,
    event,
    abortController.signal,
    runLogger,
  )
}
