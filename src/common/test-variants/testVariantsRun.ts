import { AbortControllerFast, AbortError } from '@flemist/abort-controller-fast'
import {
  isPromiseLike,
  type Obj,
  Pool,
  waitMicrotasks,
} from '@flemist/simple-utils'
import type { VariantsIterator } from './iterator/types'
import { createRunResult } from './run/createRunResult'
import type { RunState } from './run/createRunState'
import { handleModeChange } from './run/handleModeChange'
import { resolveRunOptions } from './run/resolveRunOptions'
import type { RunContext } from './run/RunContext'
import { runIterationLoop } from './run/runIterationLoop'
import { logStart, logCompleted, logModeChange } from './run/runLogger'
import type {
  CreateSaveErrorVariantsStore,
  TestVariantsTestRun,
} from './run/types'
import type {
  TestVariantsResult,
  TestVariantsRunOptions,
  TestVariantsTestOptions,
} from './types'

export async function testVariantsRun<Args extends Obj, SavedArgs = Args>(
  testRun: TestVariantsTestRun<Args>,
  variantsIterator: VariantsIterator<Args>,
  state: RunState,
  createSaveErrorVariantsStore: CreateSaveErrorVariantsStore | null,
  options?: null | TestVariantsRunOptions<Args, SavedArgs>,
): Promise<TestVariantsResult<Args>> {
  const optionsResolved = resolveRunOptions(
    options,
    createSaveErrorVariantsStore,
  )
  const {
    store,
    logOptions,
    abortSignalExternal,
    findBestError,
    dontThrowIfError,
    clock,
    clockInternal,
    parallel,
  } = optionsResolved

  const abortController = new AbortControllerFast()

  const testOptions: TestVariantsTestOptions = {
    abortSignal: abortController.signal,
    clock,
  }

  const runContext: RunContext<Args> = {
    options: optionsResolved,
    testRun,
    variantsIterator,
    testOptions,
    abortController,
    pool: parallel <= 1 ? null : new Pool(parallel),
    state,
  }

  // The loop reads aborted twice per variant. With a signal of combineAbortSignals,
  // which looks through its sources at every read, a variant took 51 ns longer
  const unsubscribe = abortSignalExternal?.subscribe(reason => {
    abortController.abort(reason)
  })

  try {
    if (store) {
      await store.replay({
        testRun,
        variantsIterator,
        testOptions,
        findBestErrorEnabled: !!findBestError,
        state,
        logOptions,
        clockInternal,
      })
    }

    logStart(logOptions, state.startMemory)
    abortController.signal.throwIfAborted()

    const modeChangeResult = handleModeChange(runContext)
    if (isPromiseLike(modeChangeResult)) {
      await modeChangeResult
    }
    logModeChange(runContext)

    await runIterationLoop(runContext)
    abortController.signal.throwIfAborted()
  } finally {
    unsubscribe?.()
    // Stops everything that the tests started and left running
    abortController.abort(new AbortError('[test-variants] the run has ended'))
  }

  logCompleted(runContext)
  // This wait ends in a later macrotask, so timers and other events can run before it ends. Without it,
  // short runs of sync tests in a row would block them until the last run ends
  await waitMicrotasks()

  return createRunResult(state, variantsIterator, dontThrowIfError)
}
