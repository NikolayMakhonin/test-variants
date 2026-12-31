import { type Obj, waitMicrotasks } from '@flemist/simple-utils'
import type { RunState } from './createRunState'
import type { RunOptionsResolved } from './resolveRunOptions'

/**
 * Call before each test. Tests that are sync, or that wait only for promises, block timers and other events. So each time
 * after yieldInterval, it returns a promise. If the next test waits for it, these events have their turn before
 */
export type YieldToEventLoop = () => null | Promise<void>

type YieldOptions = Pick<
  RunOptionsResolved<Obj>,
  'yieldInterval' | 'clockInternal'
>

/**
 * How many turns of the event loop a wait takes. With fewer, not every timer that is due runs during the wait. By a
 * measurement, Node.js and WebKit need two turns, and Chromium needs three after tests that have blocked it for a second
 */
const WAIT_TURNS = 3

export function createYieldToEventLoop(
  options: YieldOptions,
  state: Pick<RunState<Obj>, 'timeLastTest'>,
): YieldToEventLoop {
  const { yieldInterval } = options
  const clockTime = options.clockInternal.time
  let timeLastWait = clockTime.value()

  async function wait(): Promise<void> {
    // Node.js 20 before 20.15.0, 21, and 22 before 22.2.0 keep each promise that rejects before it gets a handler, until no
    // microtasks are left. So this wait also frees the memory of failed async tests there
    // see: https://github.com/nodejs/node/pull/52108
    for (let i = 0; i < WAIT_TURNS; i++) {
      // eslint-disable-next-line no-await-in-loop -- Each turn comes after the one before it
      await waitMicrotasks()
    }
    // After the wait, because it lasts long if another run works meanwhile. Else this run would wait again after one test
    timeLastWait = clockTime.value()
  }

  // Takes the time from the state. A reading of the clock here took about a fifth of the time of a run of empty tests
  return () =>
    yieldInterval && state.timeLastTest - timeLastWait >= yieldInterval
      ? wait()
      : null
}
