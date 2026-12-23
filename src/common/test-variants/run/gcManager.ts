import { garbageCollect } from 'src/common/garbage-collect/garbageCollect'
import type { RunContext } from './RunContext'

/** Check if GC should be triggered */
export function shouldTriggerGC(runContext: RunContext<any>): boolean {
  const {
    GC_Iterations,
    GC_IterationsAsync,
    GC_Interval,
    timeControllerInternal,
  } = runContext.options

  return (
    (GC_Iterations > 0 &&
      runContext.state.iterations - runContext.state.prevGcIterations >=
        GC_Iterations) ||
    (GC_IterationsAsync > 0 &&
      runContext.state.iterationsAsync -
        runContext.state.prevGcIterationsAsync >=
        GC_IterationsAsync) ||
    (GC_Interval > 0 &&
      timeControllerInternal.now() - runContext.state.prevGcTime >= GC_Interval)
  )
}

/** Trigger GC and update state */
export async function triggerGC(runContext: RunContext<any>): Promise<void> {
  const { options, state } = runContext
  state.prevGcIterations = state.iterations
  state.prevGcIterationsAsync = state.iterationsAsync
  state.prevGcTime = options.timeControllerInternal.now()
  await garbageCollect(1)
}
