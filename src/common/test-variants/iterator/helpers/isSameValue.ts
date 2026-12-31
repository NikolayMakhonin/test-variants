import { deepEqual } from '@flemist/simple-utils'
import type { Equals } from '../../types'

/** Whether two values of an arg are the same: by their content, or if they are two objects that differ, by `equals` */
export function isSameValue(
  a: unknown,
  b: unknown,
  equals?: null | Equals,
): boolean {
  return (
    deepEqual(a, b) || (!!equals && isObject(a) && isObject(b) && equals(a, b))
  )
}

function isObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null
}
