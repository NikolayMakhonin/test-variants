import {
  AbortControllerFast,
  type IAbortControllerFast,
} from '@flemist/abort-controller-fast'
import { type IPool, type Obj, Pool } from '@flemist/simple-utils'
import type { TestVariantsTemplates } from '../iterator/types'
import { VariantsIterator } from '../iterator/VariantsIterator'
import { RunLogger } from '../log/RunLogger'
import type {
  CreateSaveErrorVariantsStore,
  SaveErrorVariantsStore,
  TestVariantsRunOptionsBase,
  TestVariantsTest,
} from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import { type CallTest, createCallTest } from './createCallTest'
import { createRunState, type RunState } from './createRunState'
import {
  createYieldToEventLoop,
  type YieldToEventLoop,
} from './createYieldToEventLoop'
import { getErrorLogger } from './getErrorLogger'
import { resolveRunOptions, type RunOptionsResolved } from './resolveRunOptions'

/** What the functions that run the tests share during a run */
export type RunContext<Args extends Obj> = {
  options: RunOptionsResolved<Args>
  callTest: CallTest<Args>
  variantsIterator: VariantsIterator<Args>
  /** Ends the run. Aborted also when the abortSignal of the run options aborts */
  abortController: IAbortControllerFast
  /** Has as many slots as tests can run at the same time. Each running test of a parallel run holds one of them */
  pool: IPool
  state: RunState<Args>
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
  runOptions: TestVariantsRunOptionsBase<Args, SavedArgs>,
  createSaveErrorVariantsStore:
    null | undefined | CreateSaveErrorVariantsStore<Args>,
): RunContext<Args> {
  const options = resolveRunOptions(runOptions)
  const { clock, clockInternal, parallel } = options
  const { log, saveErrorVariants } = runOptions
  const state = createRunState<Args>()
  const abortController = new AbortControllerFast()
  const variantsIterator = createVariantsIterator(templates, options)
  const runLogger = new RunLogger(
    log,
    clockInternal.time,
    state,
    variantsIterator,
    error => {
      abortWithErrorLog(
        abortController,
        error,
        getErrorLogger({ state, runLogger }),
      )
    },
  )
  return {
    options,
    callTest: createCallTest(test, {
      ...options,
      testOptions: { abortSignal: abortController.signal, clock },
      runLogger,
      state,
    }),
    variantsIterator,
    abortController,
    pool: new Pool(parallel),
    state,
    yieldToEventLoop: createYieldToEventLoop(options, state),
    runLogger,
    store:
      saveErrorVariants && createSaveErrorVariantsStore
        ? createSaveErrorVariantsStore(
            saveErrorVariants,
            new Date(clockInternal.date.value()),
          )
        : null,
  }
}

function createVariantsIterator<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  options: RunOptionsResolved<Args>,
): VariantsIterator<Args> {
  const { findBestError } = options
  // Each option by its name, because with a spread, one that the user writes at a wrong place would act here all the same
  return new VariantsIterator({
    templates,
    iterationModes: options.iterationModes,
    cycles: options.cycles,
    limitTests: options.limitTests,
    limitTime: options.limitTime,
    getSeed: options.getSeed,
    equals: options.equals,
    limitArgOnError: findBestError?.limitArgOnError,
    includeErrorVariant: findBestError?.includeErrorVariant,
    clockInternal: options.clockInternal,
  })
}
