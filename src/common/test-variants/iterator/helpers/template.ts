import type { Obj } from '@flemist/simple-utils'
import type { Equals } from '../../types'
import type { ArgName, TestVariantsTemplates } from '../types'
import { findValueIndex } from './findValueIndex'

/**
 * Adds to each template the values that the variants have for its arg, after its own ones. A function then gives them at
 * each call. A variant with an arg that has no template adds nothing. The arrays stay as they are, because they belong to
 * the user, so a longer one takes the place of an array that lacks a value
 */
export function extendTemplates<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  variants: readonly Args[],
  equals?: null | Equals,
): void {
  const variantsKnown = variants.filter(o => hasTemplates(templates, o))
  for (const argName of Object.keys(templates) as ArgName<Args>[]) {
    // A saved variant can lack an arg that was added to the templates later
    const values = variantsKnown.filter(o => argName in o).map(o => o[argName])
    const valuesUnique = addValues([], values, equals)
    const template = templates[argName]
    templates[argName] =
      typeof template === 'function'
        ? (args: Args) => addValues(template(args), valuesUnique, equals)
        : addValues(template, valuesUnique, equals)
  }
}

/**
 * Like Array.prototype.concat, but adds only the values that the list does not have yet. When it has all of them, the
 * result is the list itself
 */
function addValues<Value>(
  values: readonly Value[],
  others: readonly Value[],
  equals?: null | Equals,
): readonly Value[] {
  // An extended template function does this at each call, so the list is copied only for a missing value
  let result: null | Value[] = null
  for (let i = 0, len = others.length; i < len; i++) {
    if (findValueIndex(result ?? values, others[i], equals) < 0) {
      result ??= [...values]
      result.push(others[i])
    }
  }
  return result ?? values
}

/** Whether each of the args has a template, except the seed, which comes from getSeed */
export function hasTemplates<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  args: Args,
): boolean {
  return Object.keys(args).every(o => o === 'seed' || o in templates)
}
