import { AbortError } from '@flemist/abort-controller-fast'
import { isPromiseLike, type Obj, waitMicrotasks } from '@flemist/simple-utils'
import { TestVariantsError } from '../TestVariantsError'
import type { TestVariantsResult } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import { handleModeChange } from './handleModeChange'
import { replaySavedVariants } from './replaySavedVariants'
import { runModes } from './runModes'

// The reason with which the signal of the tests aborts when a run has come to its end. All runs share it. With a new one for
// each run, the shortest run took 2 to 2.5 times as long in Node.js 22
const ABORT_REASON_ENDED = /* @__PURE__ */ new AbortError(
  '[test-variants] the run has ended',
)

/**
 * Makes the run from its start to its end: first the tests of the saved variants, and then the turns of the modes. Rejects
 * with the error that ends the run. The error of a failed test comes as a TestVariantsError, also the best one at the end.
 * With the option dontThrowIfError, the run gives the best one as bestError instead
 */
export async function runTestVariants<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<TestVariantsResult<Args>> {
  const { options, variantsIterator, abortController, runLogger, store } =
    runContext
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

    await runModes(runContext)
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

  return getRunResult(runContext)
}

/**
 * Gives the result of a run that has come to its end. If a test has failed, the best error is thrown instead, as a
 * TestVariantsError. With the option dontThrowIfError, the result holds this error
 */
function getRunResult<Args extends Obj>(
  runContext: RunContext<Args>,
): TestVariantsResult<Args> {
  const { options, variantsIterator, state, runLogger } = runContext
  const { bestError } = variantsIterator
  const variantError =
    bestError && new TestVariantsError(bestError, runLogger.format)
  if (variantError && !options.findBestError?.dontThrowIfError) {
    throw variantError
  }
  return { iterations: state.iterations, bestError: variantError }
}
