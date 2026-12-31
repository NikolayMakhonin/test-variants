import { RunningTests } from './RunningTests'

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
  /** The index of the test that has failed first, also in the replay, or null. The callbacks onStart and onEnd can fail it too */
  firstFailedTestIndex: number | null
  /**
   * The indexes of the failed tests whose errors the run has not handled yet, because their callbacks last, or because the
   * user debugs their variants
   */
  failedTests: Set<number>
  runningTests: RunningTests
}

export function createRunState(): RunState {
  return {
    tests: 0,
    iterations: 0,
    iterationsAsync: 0,
    timeLastTest: 0,
    maxTestDuration: 0,
    firstFailedTestIndex: null,
    failedTests: new Set(),
    runningTests: new RunningTests(),
  }
}
