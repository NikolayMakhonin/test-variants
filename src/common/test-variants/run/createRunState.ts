/**
 * The values that several parts of a run share and change while the tests run. The replay in the comments is the tests of
 * the saved variants, with which a run begins
 */
export type RunState = {
  /** How many tests have started, also in the replay, and also the repeats while the user debugs a variant */
  tests: number
  /** The sum of all iterations of the passed tests. Without the replay, so that the saved files do not change the result */
  iterations: number
  /** The sum of their async iterations. With the replay, because the log shows it beside `tests` */
  iterationsAsync: number
  /** When a test has started or ended last, by the clock clockInternal. Before the first test, it is 0 */
  timeLastTest: number
  /** How many milliseconds the longest test has taken */
  maxTestDuration: number
  /** Whether a variant has failed, also in the replay */
  hasError: boolean
  /** How many variants repeat now, because the user steps through them in the debugger */
  variantsInDebugger: number
}

export function createRunState(): RunState {
  return {
    tests: 0,
    iterations: 0,
    iterationsAsync: 0,
    timeLastTest: 0,
    maxTestDuration: 0,
    hasError: false,
    variantsInDebugger: 0,
  }
}
