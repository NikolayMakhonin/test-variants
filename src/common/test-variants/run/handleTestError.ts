import type { Obj, PromiseOrValue } from '@flemist/simple-utils'
import { TestVariantsError } from '../TestVariantsError'
import type { ArgsWithSeed } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'

/**
 * Handles the error of a test or of its callbacks. That of the test that has failed first ends the run, and is thrown as a
 * TestVariantsError, which names its variant. With findBestError, the run goes on instead, but only with variants that can
 * give a better error. If the run has a store, it saves the args of the error that ends the run, or of a new best error
 */
export function handleTestError<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
  error: unknown,
  tests: number,
): PromiseOrValue<void> {
  const {
    options,
    variantsIterator,
    abortController,
    state,
    runLogger,
    store,
  } = runContext
  // The state has the index already if the test itself has failed, but not if onStart has, or onEnd after a test that has passed
  state.firstFailedTestIndex ??= tests
  state.failedTests.delete(tests)

  if (options.findBestError) {
    const isBestError = variantsIterator.addError({ error, args, tests })
    runLogger.logDebug(
      `error of the test ${tests}, the best one now: ${isBestError}`,
    )
    return isBestError ? store?.save(args) : undefined
  }

  // The run ends with the error of the test that has failed first, even if the callbacks of this test have ended sooner
  if (state.firstFailedTestIndex !== tests) {
    return undefined
  }
  // Before the save, so that no other variant starts while it lasts
  abortWithErrorLog(abortController, error, runLogger)
  const variantError = new TestVariantsError(
    { error, args, tests },
    runLogger.format,
  )
  if (!store) {
    throw variantError
  }
  return store.save(args).then(() => {
    throw variantError
  })
}
