import type { Obj } from '@flemist/simple-utils'
import { getOwnValue } from '../../helpers/getOwnValue'
import type { Equals } from '../../types'
import type { ArgName, TestVariantsTemplates } from '../types'
import { findValueIndex } from './findValueIndex'

/**
 * Adds to each template the values that the variants have for its arg, after its own ones. A function then gives them at
 * each call. The arrays stay as they are, because they belong to the user, so a longer one takes the place of an array
 * that lacks a value
 */
export function extendTemplates<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  variants: readonly Args[],
  equals?: null | Equals,
): void {
  for (const argName of Object.keys(templates) as ArgName<Args>[]) {
    const values = variants
      // A saved variant can lack an arg that was added to the templates later
      .filter(o => getOwnValue(o, argName) !== undefined)
      .map(o => o[argName])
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

/** Gives the names of the args that have no template, except the seed, which comes from getSeed */
export function getArgNamesWithoutTemplate<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  args: Args,
): string[] {
  return (Object.keys(args) as ArgName<Args>[]).filter(
    o => o !== 'seed' && !getOwnValue(templates, o),
  )
}
