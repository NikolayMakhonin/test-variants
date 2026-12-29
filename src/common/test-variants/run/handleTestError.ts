import type { Obj, PromiseOrValue } from '@flemist/simple-utils'
import type { ArgsWithSeed } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'

/**
 * Handles the error of a test or of its callbacks. The first error ends the run, and is thrown. With findBestError, the
 * run goes on instead, but only with variants that can give a better error. If the run has a store, it saves the args of
 * the error that ends the run, or of a new best error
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
  const isFirstError = !state.hasError
  state.hasError = true

  if (options.findBestError) {
    const isBestError = variantsIterator.addError({ error, args, tests })
    runLogger.logDebug(
      `error of the test ${tests}, the best one now: ${isBestError}`,
    )
    return isBestError ? store?.save(args) : undefined
  }

  // Another error has already ended the run
  if (!isFirstError) {
    return undefined
  }
  // Before the save, so that no other variant starts while it lasts
  abortWithErrorLog(abortController, error, runLogger)
  if (!store) {
    throw error
  }
  return store.save(args).then(() => {
    throw error
  })
}
