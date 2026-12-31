import type { Equals, SavedVariant } from '../../types'
import type { Template, TemplateArray, TestArgs } from '../types'
import { getMissingValues } from './getMissingValues'

/** A variant of a template. Its arrays hold one item for each arg, in the order of the template */
export type Variant = {
  args: TestArgs
  /** All values that the template gives for the arg in this variant */
  argValues: readonly TemplateArray[]
  /** The index of the value of the arg among these values, or their count if the template does not give the value */
  indexes: readonly number[]
  /** Whether the template does not give the value of an arg, but only a saved variant. No mode of the run tests such a variant */
  isOnlySaved: boolean
  /** The keys of the args whose objects the template makes anew at each call. With one, it never gives the same args twice */
  newObjectArgs: readonly string[]
}

/**
 * Lists all variants of a template in the order of the mode forward. The values that only the saved variants have come after
 * those of the template, as a run with the option extendTemplates should count them. A template without args has one variant,
 * without args too, as nested loops over no values would run their body once
 */
export function getVariants(
  template: Template,
  savedVariants: readonly SavedVariant<TestArgs>[] = [],
  equals?: null | Equals,
): Variant[] {
  const argKeys = Object.keys(template)
  let variants: Variant[] = [
    {
      args: {},
      argValues: [],
      indexes: [],
      isOnlySaved: false,
      newObjectArgs: [],
    },
  ]
  for (let i = 0; i < argKeys.length; i++) {
    const key = argKeys[i]
    const argTemplate = template[key]
    variants = variants.flatMap(
      ({ args, argValues, indexes, isOnlySaved, newObjectArgs }) => {
        function getValues(): TemplateArray {
          return typeof argTemplate === 'function'
            ? argTemplate(args)
            : argTemplate
        }
        const values = getValues()
        const valuesOfNextCall = getValues()
        const missingValues = getMissingValues(
          values,
          key,
          savedVariants,
          equals,
        )
        return [...values, ...missingValues].map((value, index) => {
          const isMissing = index >= values.length
          return {
            args: { ...args, [key]: value },
            argValues: [...argValues, values],
            indexes: [...indexes, Math.min(index, values.length)],
            isOnlySaved: isOnlySaved || isMissing,
            newObjectArgs:
              isMissing || value === valuesOfNextCall[index]
                ? newObjectArgs
                : [...newObjectArgs, key],
          }
        })
      },
    )
  }
  return variants
}
