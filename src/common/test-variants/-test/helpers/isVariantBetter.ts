import type { LimitArgOnError } from '../../types'
import type { Variant } from './getVariants'

/**
 * Whether an error of the variant would be better than the error of another variant: it comes before the other one, and
 * none of its args that limitArgOnError limits has a greater index
 */
export function isVariantBetter(
  variants: readonly Variant[],
  variantIndex: number,
  errorVariantIndex: number,
  limitArgOnError: null | undefined | boolean | LimitArgOnError,
): boolean {
  if (variantIndex >= errorVariantIndex) {
    return false
  }
  const { args, argValues, indexes } = variants[variantIndex]
  const indexesMax = variants[errorVariantIndex].indexes
  return Object.keys(args).every((name, i) => {
    const maxValueIndex = indexesMax[i]
    const isLimited =
      typeof limitArgOnError === 'function'
        ? limitArgOnError({ name, values: argValues[i], maxValueIndex })
        : limitArgOnError
    return !isLimited || indexes[i] <= maxValueIndex
  })
}
