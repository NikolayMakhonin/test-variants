import type { Equals } from '../../types'
import type { TestArgs } from '../types'
import type { Variant } from './getVariants'

/**
 * Finds the variant that a run should test for a saved one: that with the same args, except the seed, which no template
 * gives. Returns its index, or -1 if there is none
 */
export function findSavedVariantIndex(
  variants: readonly Variant[],
  savedArgs: TestArgs,
  equals: null | undefined | Equals,
): number {
  const savedArgKeys = Object.keys(savedArgs).filter(o => o !== 'seed')
  return variants.findIndex(({ args }) => {
    const argKeys = Object.keys(args)
    return (
      argKeys.length === savedArgKeys.length &&
      argKeys.every(
        o =>
          o in savedArgs &&
          (equals ? equals(args[o], savedArgs[o]) : args[o] === savedArgs[o]),
      )
    )
  })
}
