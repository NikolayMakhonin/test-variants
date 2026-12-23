import type { ITimeController } from '@flemist/time-controller'
import type { ModeChangeEvent } from '../types'

/** Runtime state for test variants run */
export type RunState = {
  startTime: number

  // Memory tracking
  startMemory: number | null

  // Iteration state
  /** Number of variants that repeat now while the user steps through them in the JS debugger */
  debugVariants: number
  /** A variant has failed since the end of the replay of saved variants */
  hasError: boolean
  /** Number of test function calls */
  tests: number
  /**
   * Sum of iterationsSync + iterationsAsync from test results, which the run returns.
   * Does not count the replay of saved variants, so that the saved files do not change it
   */
  iterations: number
  /** Sum of iterationsAsync from test results. Counts the replay too, because the log shows it beside tests */
  iterationsAsync: number
  /** Maximum duration of a single test run in ms */
  maxTestDuration: number

  // Logging state
  prevLogTime: number
  prevLogMemory: number | null
  /** Mode change event waiting to be logged with next progress */
  pendingModeChange: ModeChangeEvent | null

  // GC tracking
  prevGcTime: number
  prevGcIterations: number
  prevGcIterationsAsync: number
}

/** Create initial run state */
export function createRunState(
  timeControllerInternal: ITimeController,
  startMemory: number | null,
): RunState {
  const startTime = timeControllerInternal.now()

  return {
    startTime,
    startMemory,
    debugVariants: 0,
    hasError: false,
    tests: 0,
    iterations: 0,
    iterationsAsync: 0,
    maxTestDuration: 0,
    prevLogTime: startTime,
    prevLogMemory: startMemory,
    pendingModeChange: null,
    prevGcTime: startTime,
    prevGcIterations: 0,
    prevGcIterationsAsync: 0,
  }
}
