import {
  AbortControllerFast,
  type IAbortControllerFast,
} from '@flemist/abort-controller-fast'
import { type IPool, type Obj, Pool } from '@flemist/simple-utils'
import { createTestRun } from '../createTestRun'
import type { TestVariantsTemplates } from '../iterator/types'
import { VariantsIterator } from '../iterator/VariantsIterator'
import { RunLogger } from '../log/RunLogger'
import type {
  TestVariantsRunOptions,
  TestVariantsTest,
  TestVariantsTestOptions,
} from '../types'
import { createRunState, type RunState } from './createRunState'
import {
  createYieldToEventLoop,
  type YieldToEventLoop,
} from './createYieldToEventLoop'
import { resolveRunOptions, type RunOptionsResolved } from './resolveRunOptions'
import type {
  CreateSaveErrorVariantsStore,
  SaveErrorVariantsStore,
  TestVariantsTestRun,
} from './types'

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
  runLogger: RunLogger
  /** Keeps the variants of errors for the next runs. It is null if the run saves none */
  store: SaveErrorVariantsStore<Args> | null
}

/**
 * Creates the parts of a run from what the user gives. Without createSaveErrorVariantsStore, the option saveErrorVariants
 * does nothing
 */
export function createRunContext<Args extends Obj, SavedArgs>(
  test: TestVariantsTest<Args>,
  templates: TestVariantsTemplates<Args>,
  runOptions: TestVariantsRunOptions<Args, SavedArgs>,
  createSaveErrorVariantsStore: CreateSaveErrorVariantsStore<Args> | null,
): RunContext<Args> {
  const options = resolveRunOptions(runOptions)
  const { logOptions, clock, clockInternal, parallel } = options
  const { saveErrorVariants } = runOptions
  const state = createRunState()
  const abortController = new AbortControllerFast()
  const variantsIterator = new VariantsIterator<Args>({
    ...options,
    ...options.findBestError,
    templates,
  })
  return {
    options,
    testRun: createTestRun(test, { ...options, state }),
    variantsIterator,
    testOptions: { abortSignal: abortController.signal, clock },
    abortController,
    pool: new Pool(parallel),
    state,
    yieldToEventLoop: createYieldToEventLoop(options, state),
    runLogger: new RunLogger(
      logOptions,
      clockInternal.time,
      state,
      variantsIterator,
    ),
    store:
      saveErrorVariants && createSaveErrorVariantsStore
        ? createSaveErrorVariantsStore(saveErrorVariants, clockInternal)
        : null,
  }
}
