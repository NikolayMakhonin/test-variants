import type { IClock } from '@flemist/simple-utils'

/** Runtime state for test variants run */
export type RunState = {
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

  // GC tracking
  timePrevGc: number
  prevGcIterations: number
  prevGcIterationsAsync: number
}

/** Create initial run state */
export function createRunState(clockInternal: IClock): RunState {
  return {
    debugVariants: 0,
    hasError: false,
    tests: 0,
    iterations: 0,
    iterationsAsync: 0,
    maxTestDuration: 0,
    timePrevGc: clockInternal.time.value(),
    prevGcIterations: 0,
    prevGcIterationsAsync: 0,
  }
}
