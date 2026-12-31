import type { Equals, SavedVariant } from '../../types'
import type { TemplateArray, TestArgs } from '../types'
import { isSameValue } from './isSameValue'

/**
 * Gives the values that the saved variants have for an arg, and that are not among `values`. Two objects with the same
 * content are two values here, because a run should test each saved variant with its own object
 */
export function getMissingValues(
  values: TemplateArray,
  argKey: string,
  savedVariants: readonly SavedVariant<TestArgs>[],
  equals: null | undefined | Equals,
): TemplateArray {
  const savedValues = savedVariants
    .filter(o => argKey in o.args)
    .map(o => o.args[argKey])
  return [...new Set(savedValues)].filter(
    savedValue => !values.some(o => isSameValue(o, savedValue, equals)),
  )
}
