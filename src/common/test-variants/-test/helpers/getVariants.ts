import type { Template, TemplateArray, TestArgs } from '../types'

/** A variant of a template. Its arrays hold one item for each arg, in the order of the template */
export type Variant = {
  args: TestArgs
  /** All values that the template gives for the arg in this variant */
  argValues: readonly TemplateArray[]
  /** The index of the value of the arg among these values */
  indexes: readonly number[]
  /** The keys of the args whose objects the template makes anew at each call. With one, it never gives the same args twice */
  newObjectArgs: readonly string[]
}

/**
 * Lists all variants of a template in the order of the mode forward. A template without args has one variant, without args
 * too, as nested loops over no values would run their body once
 */
export function getVariants(template: Template): Variant[] {
  const argKeys = Object.keys(template)
  let variants: Variant[] = [
    { args: {}, argValues: [], indexes: [], newObjectArgs: [] },
  ]
  for (let i = 0; i < argKeys.length; i++) {
    const key = argKeys[i]
    const argTemplate = template[key]
    variants = variants.flatMap(
      ({ args, argValues, indexes, newObjectArgs }) => {
        function getValues(): TemplateArray {
          return typeof argTemplate === 'function'
            ? argTemplate(args)
            : argTemplate
        }
        const values = getValues()
        const valuesOfNextCall = getValues()
        return values.map((value, index) => ({
          args: { ...args, [key]: value },
          argValues: [...argValues, values],
          indexes: [...indexes, index],
          newObjectArgs:
            value === valuesOfNextCall[index]
              ? newObjectArgs
              : [...newObjectArgs, key],
        }))
      },
    )
  }
  return variants
}
