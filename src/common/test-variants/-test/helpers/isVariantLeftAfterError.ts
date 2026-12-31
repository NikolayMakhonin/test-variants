import type { Equals, LimitArgOnError } from '../../types'
import type { TemplateArray } from '../types'
import type { Variant } from './getVariants'

/**
 * Whether the run can still test the variant after the error of another one: it comes before the other one, and none of
 * its args that limitArgOnError limits has a later value than this arg in the other variant. An arg is limited only if
 * both variants have the same list of values for it, because the order of one list tells nothing about another
 */
export function isVariantLeftAfterError(
  variants: readonly Variant[],
  variantIndex: number,
  errorVariantIndex: number,
  limitArgOnError: null | undefined | boolean | LimitArgOnError,
  equals: null | undefined | Equals,
): boolean {
  if (variantIndex >= errorVariantIndex) {
    return false
  }
  const { args, argValues, indexes } = variants[variantIndex]
  const errorVariant = variants[errorVariantIndex]
  return Object.keys(args).every((name, i) => {
    const values = argValues[i]
    const maxValueIndex = errorVariant.indexes[i]
    if (
      indexes[i] <= maxValueIndex ||
      !isSameList(values, errorVariant.argValues[i], equals)
    ) {
      return true
    }
    const isLimited =
      typeof limitArgOnError === 'function'
        ? limitArgOnError({ name, values, maxValueIndex })
        : limitArgOnError
    return !isLimited
  })
}

/** Whether both lists hold the same values in the same order */
function isSameList(
  a: TemplateArray,
  b: TemplateArray,
  equals: null | undefined | Equals,
): boolean {
  return (
    a.length === b.length &&
    a.every((value, i) =>
      equals ? equals(value, b[i]) : Object.is(value, b[i]),
    )
  )
}
