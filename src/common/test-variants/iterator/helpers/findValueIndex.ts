import type { Equals } from '../../types'
import { isSameValue } from './isSameValue'

/**
 * Like Array.prototype.indexOf, but finds the first of the values that is the same as the given one by isSameValue. It asks
 * `equals` only if none of them has the same content, because a function that is written for the objects of one arg can take
 * any two of another arg for the same
 */
export function findValueIndex(
  values: readonly unknown[],
  value: unknown,
  equals?: null | Equals,
): number {
  const index = values.findIndex(o => isSameValue(o, value))
  return index < 0 && equals
    ? values.findIndex(o => isSameValue(o, value, equals))
    : index
}
