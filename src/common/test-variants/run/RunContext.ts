import type { IAbortControllerFast } from '@flemist/abort-controller-fast'
import type { IPool, Obj } from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { TestVariantsTestOptions } from '../types'
import type { RunState } from './createRunState'
import type { YieldToEventLoop } from './createYieldToEventLoop'
import type { RunOptionsResolved } from './resolveRunOptions'
import type { TestVariantsTestRun } from './types'

/** Context for test variants iteration loop */
export type RunContext<Args extends Obj> = {
  options: RunOptionsResolved<Args>
  testRun: TestVariantsTestRun<Args>
  variantsIterator: VariantsIterator<Args>
  testOptions: TestVariantsTestOptions
  /** Ends the run. Aborted also when the abortSignal of the run options aborts */
  abortController: IAbortControllerFast
  pool: IPool | null
  state: RunState
  yieldToEventLoop: YieldToEventLoop
}
