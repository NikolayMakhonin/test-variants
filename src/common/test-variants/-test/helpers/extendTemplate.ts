import type { SavedVariant } from '../../run/types'
import type { Equals } from '../../types'
import type { Template, TemplateArray, TestArgs } from '../types'

/**
 * Adds the values of the saved variants to a template as the option extendTemplates should do it: each value that an arg
 * lacks comes after its other values. A saved variant with an arg that has no template adds nothing
 */
export function extendTemplate(
  template: Template,
  savedVariants: readonly SavedVariant<TestArgs>[],
  equals: null | undefined | Equals,
): Template {
  const savedArgs = savedVariants
    .map(o => o.args)
    .filter(args => Object.keys(args).every(o => o === 'seed' || o in template))

  function addValues(argKey: string, values: TemplateArray): TemplateArray {
    const result = [...values]
    for (const args of savedArgs.filter(o => argKey in o)) {
      const value = args[argKey]
      if (!result.some(o => (equals ? equals(o, value) : o === value))) {
        result.push(value)
      }
    }
    return result
  }

  return Object.fromEntries(
    Object.entries(template).map(([argKey, argTemplate]) => [
      argKey,
      typeof argTemplate === 'function'
        ? (args: Partial<TestArgs>) => addValues(argKey, argTemplate(args))
        : addValues(argKey, argTemplate),
    ]),
  )
}
