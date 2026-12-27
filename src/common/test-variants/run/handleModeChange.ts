import type { PromiseOrValue } from '@flemist/simple-utils'
import type { ModeChangeEvent } from '../types'
import { callWithErrorLog } from './callWithErrorLog'
import type { RunContext } from './RunContext'

/** Calls onModeChange with the current mode of the iterator, and leaves the event for the log */
export function handleModeChange(
  runContext: RunContext<any>,
): PromiseOrValue<void> {
  const { options, variantsIterator, state } = runContext
  const { modeConfigs, modeIndex } = variantsIterator

  const event: ModeChangeEvent = {
    mode: modeConfigs[modeIndex],
    modeIndex,
    // The iterator counts neither the replayed variants nor the repeats in the debugger
    tests: state.tests,
  }
  state.pendingModeChange = event

  const { onModeChange, logOptions } = options
  if (onModeChange) {
    return callWithErrorLog('onModeChange', onModeChange, event, logOptions)
  }
}
