import type { IAbortControllerFast } from '@flemist/abort-controller-fast'
import type { IPool, Obj } from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { TestVariantsTestOptions } from '../types'
import type { RunState } from './createRunState'
import type { YieldToEventLoop } from './createYieldToEventLoop'
import type { RunOptionsResolved } from './resolveRunOptions'
import type { TestVariantsTestRun } from './types'

/** What the functions that run the tests share during a run */
export type RunContext<Args extends Obj> = {
  options: RunOptionsResolved<Args>
  testRun: TestVariantsTestRun<Args>
  variantsIterator: VariantsIterator<Args>
  testOptions: TestVariantsTestOptions
  /** Ends the run. Aborted also when the abortSignal of the run options aborts */
  abortController: IAbortControllerFast
  /** Has as many slots as tests can run at the same time. Each running test of a parallel run holds one of them */
  pool: IPool
  state: RunState
  yieldToEventLoop: YieldToEventLoop
}
