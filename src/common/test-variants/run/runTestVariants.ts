import { AbortError } from '@flemist/abort-controller-fast'
import { isPromiseLike, type Obj, waitMicrotasks } from '@flemist/simple-utils'
import type { TestVariantsResult } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import { getErrorLogger } from './getErrorLogger'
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
  const { options, abortController, state, runLogger, store } = runContext

  // The loop reads aborted twice per variant. With a signal of combineAbortSignals, which looks through its sources at
  // every read, a variant took 51 ns longer
  const unsubscribe = options.abortSignal?.subscribe(reason => {
    abortWithErrorLog(abortController, reason, runLogger)
  })

  try {
    if (store) {
      await replaySavedVariants(runContext, store)
    }
    // After the error of a saved variant, only useToFindBestError lets the run go on
    if (!state.bestFailedTest || options.replayOptions.useToFindBestError) {
      await testByModes(runContext)
    }
  } catch (error) {
    abortWithErrorLog(abortController, error, getErrorLogger(runContext))
    throw getRunError(runContext, error)
  } finally {
    runLogger.stopProgress()
    unsubscribe?.()
  }

  // The abort stops everything that the tests have left running
  const { bestFailedTest } = state
  if (bestFailedTest) {
    abortWithErrorLog(abortController, ABORT_REASON_ENDED, bestFailedTest)
    bestFailedTest.log(() => {
      runLogger.logEnd()
    })
  } else {
    // If a subscriber or the log throws, no other error tells that the run has failed, so its error comes out here
    abortController.abort(ABORT_REASON_ENDED)
    runLogger.logEnd()
  }

  // This wait ends in a later macrotask, so timers and other events can run before it ends. Without it,
  // short runs of sync tests in a row would block them until the last run ends. It comes after the abort, so that what the
  // tests have left running can end before the run does
  await waitMicrotasks()

  return getRunResult(runContext)
}

/** Tests the variants of the templates in the turns of the modes. Throws the error or the reason of the abort that ends it */
async function testByModes<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<void> {
  const { variantsIterator, abortController, runLogger } = runContext
  const { signal } = abortController
  // An abort can have come during the tests of the saved variants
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
  variantsIterator.throwIfNoTests()
}

/**
 * Gives the result of a run that has come to its end. If a test has failed, the best error is thrown instead, as a
 * TestVariantsError. With the option dontThrowIfError, the result holds this error
 */
function getRunResult<Args extends Obj>({
  options,
  state,
}: RunContext<Args>): TestVariantsResult<Args> {
  const bestError = state.bestFailedTest?.createError() ?? null
  if (bestError && !options.findBestError?.dontThrowIfError) {
    throw bestError
  }
  return { iterations: state.iterations, bestError }
}

/**
 * Gives the error with which the run rejects, from the one that has ended it. If a test has failed, this is a
 * TestVariantsError of its error, or with findBestError of the best one. If another error has ended the run, it is among the
 * later errors of the test. The reason of an abort by the user comes as it is with findBestError, because the error of a test
 * does not end such a run
 */
function getRunError<Args extends Obj>(
  { options, state }: RunContext<Args>,
  error: unknown,
): unknown {
  const { abortSignal, findBestError } = options
  const isAbortedByUser =
    findBestError && abortSignal?.aborted && abortSignal.reason === error
  return state.bestFailedTest && !isAbortedByUser
    ? state.bestFailedTest.createErrorAfter(error)
    : error
}
