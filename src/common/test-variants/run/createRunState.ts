import type { Obj } from '@flemist/simple-utils'
import type { FailedTest } from './FailedTest'
import { RunningTests } from './RunningTests'

/**
 * The values that several parts of a run share and change while the tests run. The replay in the comments is the tests of
 * the saved variants, with which a run begins
 */
export type RunState<Args extends Obj> = {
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
  /**
   * The failed test with whose error the run ends as things stand, or null. It is the first one, also of the replay, from its
   * failure on, and with findBestError each later one with a better error. The callbacks onStart and onEnd can fail a test
   * too
   */
  bestFailedTest: FailedTest<Args> | null
  /**
   * The indexes of the failed tests that the run still handles, because the save of a variant or a callback lasts, or
   * because the user debugs a variant
   */
  failedTests: Set<number>
  runningTests: RunningTests
}

export function createRunState<Args extends Obj>(): RunState<Args> {
  return {
    tests: 0,
    iterations: 0,
    iterationsAsync: 0,
    timeLastTest: 0,
    maxTestDuration: 0,
    bestFailedTest: null,
    failedTests: new Set(),
    runningTests: new RunningTests(),
  }
}
