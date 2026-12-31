import type { Equals } from '../../types'
import type { TestArgs } from '../types'
import type { Variant } from './getVariants'

/**
 * Finds the variant that a run should test for a saved one: that with the same args. An arg that the saved one lacks has the
 * first value of its template there. Returns the index of the variant, or -1 if there is none
 */
export function findSavedVariantIndex(
  variants: readonly Variant[],
  savedArgs: TestArgs,
  equals: null | undefined | Equals,
): number {
  return variants.findIndex(({ args, indexes }) =>
    Object.keys(args).every((argKey, i) => {
      if (!(argKey in savedArgs)) {
        return indexes[i] === 0
      }
      const value = savedArgs[argKey]
      return equals ? equals(args[argKey], value) : args[argKey] === value
    }),
  )
}
