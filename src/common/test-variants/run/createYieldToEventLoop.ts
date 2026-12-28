import { type Obj, waitMicrotasks } from '@flemist/simple-utils'
import type { RunState } from './createRunState'
import type { RunOptionsResolved } from './resolveRunOptions'

/**
 * Call before each test. Tests that are sync, or that wait only for promises, block timers and other events. So from time
 * to time, it returns a promise. If the next test waits for it, these events have their turn before
 */
export type YieldToEventLoop = () => null | Promise<void>

type YieldOptions = Pick<
  RunOptionsResolved<Obj>,
  'GC_Iterations' | 'GC_IterationsAsync' | 'GC_Interval' | 'clockInternal'
>

export function createYieldToEventLoop(
  options: YieldOptions,
  state: Pick<RunState, 'iterations' | 'iterationsAsync'>,
): YieldToEventLoop {
  const clockTime = options.clockInternal.time
  let timePrev = clockTime.value()
  let iterationsPrev = 0
  let iterationsAsyncPrev = 0

  function isDue(): boolean {
    return (
      (options.GC_Iterations > 0 &&
        state.iterations - iterationsPrev >= options.GC_Iterations) ||
      (options.GC_IterationsAsync > 0 &&
        state.iterationsAsync - iterationsAsyncPrev >=
          options.GC_IterationsAsync) ||
      (options.GC_Interval > 0 &&
        clockTime.value() - timePrev >= options.GC_Interval)
    )
  }

  async function wait(): Promise<void> {
    // Node.js before 20.15.0 keeps each promise that rejects before it gets a handler, until no microtasks are left. So
    // this wait also frees the memory of failed async tests there
    // see: https://github.com/nodejs/node/pull/52108
    await waitMicrotasks()
    // After the wait, because it lasts long if another run works meanwhile. Else this run would wait again after one test
    timePrev = clockTime.value()
    iterationsPrev = state.iterations
    iterationsAsyncPrev = state.iterationsAsync
  }

  return () => (isDue() ? wait() : null)
}
