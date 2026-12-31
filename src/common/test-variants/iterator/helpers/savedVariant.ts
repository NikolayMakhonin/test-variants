import type { Obj } from '@flemist/simple-utils'
import { getOwnValue } from '../../helpers/getOwnValue'
import type { ArgsWithSeed, Equals } from '../../types'
import type { ArgName, TemplateVariant, TestVariantsTemplates } from '../types'
import { findValueIndex } from './findValueIndex'
import { isSameValue } from './isSameValue'
import { getArgValues } from './template'

type FindSavedVariantOptions = {
  /** Tells whether two objects of an arg are the same, if they differ in their content */
  equals?: null | Equals
  /** With true, a value that the template does not give stays as it is saved */
  extendTemplates?: null | boolean
}

/**
 * Finds the variant that a run tests for these saved args: the one of the templates with the same values. Each arg needs a
 * template, except the seed, which stays as it is saved. Returns null if the templates do not give such a variant
 */
export function findSavedVariant<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  savedArgs: ArgsWithSeed<Args>,
  options: FindSavedVariantOptions,
): TemplateVariant<Args> | null {
  const args = {} as Args
  const indexes: number[] = []
  for (const argName of Object.keys(templates) as ArgName<Args>[]) {
    const template = templates[argName]
    const values: readonly unknown[] =
      typeof template === 'function' ? template(args) : template
    const found = findSavedValue(values, savedArgs, argName, options)
    if (!found) {
      return null
    }
    args[argName] = found.value as Args[typeof argName]
    indexes.push(found.index)
  }
  // Only the seed stays from the saved args, because each other arg has a template
  return { args: { ...savedArgs, ...args }, indexes }
}

/**
 * Gives the names of the args whose values a later run would not find again, if a store gives it savedArgs for a failed
 * variant. It looks for each arg among the values that its template gives for the other args of this variant, so an arg
 * that is not found says nothing about those after it
 */
export function getArgNamesNotFoundAgain<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  { args, indexes }: TemplateVariant<Args>,
  savedArgs: ArgsWithSeed<Args>,
  options: FindSavedVariantOptions,
): string[] {
  const argValues = getArgValues(templates, args)
  const argNames: string[] = (Object.keys(templates) as ArgName<Args>[]).filter(
    (argName, i) => {
      const found = findSavedValue(argValues[i], savedArgs, argName, options)
      // A template function can make new objects at each call, so the value at the same index counts as the same one. At
      // another index, it can be the same one if the list has it twice
      return (
        !found ||
        (found.index !== indexes[i] && !isSameValue(found.value, args[argName]))
      )
    },
  )
  // The seed has no template, so a later run takes it as the store gives it
  if (!isSameValue(args.seed, savedArgs.seed, options.equals)) {
    argNames.push('seed')
  }
  return argNames
}

type FoundValue = {
  value: unknown
  /** The index of the value among those of the template, or after them if the template does not give it */
  index: number
}

/**
 * Finds the value that a run takes for a saved arg, among the values that its template gives. If the arg is missing or
 * undefined, this is undefined if the template gives it, and otherwise the first value. Returns null if there is none
 */
function findSavedValue<Args extends Obj>(
  values: readonly unknown[],
  savedArgs: Args,
  argName: ArgName<Args>,
  { equals, extendTemplates }: FindSavedVariantOptions,
): FoundValue | null {
  const savedValue = getOwnValue(savedArgs, argName)
  const index = findValueIndex(values, savedValue, equals)
  if (index >= 0) {
    return { value: values[index], index }
  }
  if (savedValue === undefined) {
    return values.length > 0 ? { value: values[0], index: 0 } : null
  }
  return extendTemplates ? { value: savedValue, index: values.length } : null
}
