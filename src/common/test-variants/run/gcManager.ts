import { waitMicrotasks } from '@flemist/simple-utils'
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
  // Timers and other events can run during this wait. Without it, failed async tests would also fill the memory
  // in Node.js 20.0.0, which keeps every promise that rejects before it gets a handler, until no microtasks are left
  // see: https://github.com/nodejs/node/blob/v20.0.0/lib/internal/process/promises.js#L160
  await waitMicrotasks()
}
