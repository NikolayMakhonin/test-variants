import type { Obj, PromiseOrValue } from '@flemist/simple-utils'
import type { ArgsWithSeed } from '../types'
import type { RunContext } from './RunContext'

/**
 * Saves the args of the variant that failed, when the run has a store, and ends the run with the error.
 * With findBestError, the run goes on, and only the args of a new best error are saved
 */
export function handleError<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
  error: unknown,
  tests: number,
): PromiseOrValue<void> {
  const { options, variantsIterator, abortController, pool, state } = runContext
  const { store, logOptions } = options
  const isFirstError = !state.hasError
  state.hasError = true

  if (options.findBestError) {
    const prevLimit = variantsIterator.limit
    variantsIterator.addLimit({ args, error, tests })
    if (pool && logOptions.debug) {
      logOptions.func(
        'debug',
        options.sequentialOnError && isFirstError
          ? `[test-variants] sequentialOnError: switching to sequential`
          : `[test-variants] parallel error in findBestError mode, continuing with new limits`,
      )
    }
    // The limit holds the best error, and stays the same when this error does not replace it
    if (variantsIterator.limit === prevLimit) {
      return
    }
    return store?.save(args)
  }

  // Another error has already ended the run
  if (!isFirstError) {
    return
  }
  // Before the save, so that no other variant starts while it lasts
  abortController.abort(error)
  if (!store) {
    throw error
  }
  return store.save(args).then(() => {
    throw error
  })
}
