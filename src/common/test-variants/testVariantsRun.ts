import { AbortControllerFast, AbortError } from '@flemist/abort-controller-fast'
import {
  isPromiseLike,
  type Obj,
  Pool,
  waitMicrotasks,
} from '@flemist/simple-utils'
import type { VariantsIterator } from './iterator/VariantsIterator'
import { RunLogger } from './log/RunLogger'
import { createRunResult } from './run/createRunResult'
import type { RunState } from './run/createRunState'
import { createYieldToEventLoop } from './run/createYieldToEventLoop'
import { handleModeChange } from './run/handleModeChange'
import type { RunOptionsResolved } from './run/resolveRunOptions'
import type { RunContext } from './run/RunContext'
import { runIterationLoop } from './run/runIterationLoop'
import type { TestVariantsTestRun } from './run/types'
import type { TestVariantsResult, TestVariantsTestOptions } from './types'

export async function testVariantsRun<Args extends Obj>(
  testRun: TestVariantsTestRun<Args>,
  variantsIterator: VariantsIterator<Args>,
  state: RunState,
  options: RunOptionsResolved<Args>,
): Promise<TestVariantsResult<Args>> {
  const {
    store,
    logOptions,
    abortSignalExternal,
    findBestError,
    dontThrowIfError,
    clock,
    clockInternal,
    parallel,
  } = options

  const runLogger = new RunLogger(
    logOptions,
    clockInternal.time,
    state,
    variantsIterator,
  )
  const yieldToEventLoop = createYieldToEventLoop(options, state)
  const abortController = new AbortControllerFast()

  const testOptions: TestVariantsTestOptions = {
    abortSignal: abortController.signal,
    clock,
  }

  const runContext: RunContext<Args> = {
    options,
    testRun,
    variantsIterator,
    testOptions,
    abortController,
    pool: parallel <= 1 ? null : new Pool(parallel),
    state,
    yieldToEventLoop,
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
        runLogger,
        yieldToEventLoop,
      })
    }

    runLogger.logStart()
    abortController.signal.throwIfAborted()

    const modeChangeResult = handleModeChange(runContext)
    if (isPromiseLike(modeChangeResult)) {
      await modeChangeResult
    }
    runLogger.logMode()

    await runIterationLoop(runContext)
    abortController.signal.throwIfAborted()
  } finally {
    runLogger.stopProgress()
    unsubscribe?.()
    // Stops everything that the tests started and left running
    abortController.abort(new AbortError('[test-variants] the run has ended'))
  }

  runLogger.logEnd()
  // This wait ends in a later macrotask, so timers and other events can run before it ends. Without it,
  // short runs of sync tests in a row would block them until the last run ends
  await waitMicrotasks()

  return createRunResult(state, variantsIterator, dontThrowIfError)
}
