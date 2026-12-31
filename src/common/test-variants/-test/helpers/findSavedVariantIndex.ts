import type { Equals } from '../../types'
import type { TestArgs } from '../types'
import type { Variant } from './getVariants'
import { isSameValue } from './isSameValue'

/**
 * Finds the variant that a run should test for a saved one: that with the same args. An arg that the saved one lacks has the
 * first value of its template there. Returns the index of the variant, or -1 if there is none
 */
export function findSavedVariantIndex(
  variants: readonly Variant[],
  savedArgs: TestArgs,
  equals: null | undefined | Equals,
): number {
  return variants.findIndex(({ args, argValues, indexes }) =>
    Object.keys(args).every((argKey, i) => {
      const value = args[argKey]
      if (!(argKey in savedArgs)) {
        return value === argValues[i][0]
      }
      const savedValue = savedArgs[argKey]
      // If the template does not give the value, the run tests the saved one itself, not an equal one of another file
      return indexes[i] < argValues[i].length
        ? isSameValue(value, savedValue, equals)
        : value === savedValue
    }),
  )
}
