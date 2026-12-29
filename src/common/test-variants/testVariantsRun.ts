import { AbortError } from '@flemist/abort-controller-fast'
import { isPromiseLike, type Obj, waitMicrotasks } from '@flemist/simple-utils'
import { abortWithErrorLog } from './run/abortWithErrorLog'
import type { RunContext } from './run/createRunContext'
import { handleModeChange } from './run/handleModeChange'
import { replaySavedVariants } from './run/replaySavedVariants'
import { runIterationLoop } from './run/runIterationLoop'
import type { TestVariantsResult } from './types'

// The reason with which the signal of the tests aborts when a run has come to its end. All runs share it. With a new one for
// each run, the shortest run took 2 to 2.5 times as long in Node.js 22
const ABORT_REASON_ENDED = /* @__PURE__ */ new AbortError(
  '[test-variants] the run has ended',
)

/**
 * Makes the run from its start to its end: first the tests of the saved variants, and then the turns of the modes. Rejects
 * with the error that ends the run, or at the end with the best error, unless the option dontThrowIfError is on
 */
export async function testVariantsRun<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<TestVariantsResult<Args>> {
  const {
    options,
    variantsIterator,
    abortController,
    state,
    runLogger,
    store,
  } = runContext
  const { signal } = abortController

  // The loop reads aborted twice per variant. With a signal of combineAbortSignals, which looks through its sources at
  // every read, a variant took 51 ns longer
  const unsubscribe = options.abortSignal?.subscribe(reason => {
    abortWithErrorLog(abortController, reason, runLogger)
  })

  try {
    if (store) {
      await replaySavedVariants(runContext, store)
    }
    signal.throwIfAborted()

    runLogger.logStart()
    const promiseOrVoid = handleModeChange(runContext)
    // Sync tests run inside of the call, so the caller can read their results right after it. An await without this check
    // would delay them until the call has returned
    if (isPromiseLike(promiseOrVoid)) {
      await promiseOrVoid
    }
    runLogger.logMode()

    await runIterationLoop(runContext)
    signal.throwIfAborted()
  } catch (error) {
    abortWithErrorLog(abortController, error, runLogger)
    throw error
  } finally {
    runLogger.stopProgress()
    unsubscribe?.()
  }

  // The abort stops everything that the tests have left running
  const { bestError } = variantsIterator
  if (bestError) {
    abortWithErrorLog(abortController, ABORT_REASON_ENDED, runLogger)
  } else {
    // If a subscriber throws, no other error tells that the run has failed, so its error comes out here
    abortController.abort(ABORT_REASON_ENDED)
  }

  runLogger.logEnd()
  // This wait ends in a later macrotask, so timers and other events can run before it ends. Without it,
  // short runs of sync tests in a row would block them until the last run ends. It comes after the abort, so that what the
  // tests have left running can end before the run does
  await waitMicrotasks()

  if (bestError && !options.findBestError?.dontThrowIfError) {
    throw bestError.error
  }
  return { iterations: state.iterations, bestError }
}
