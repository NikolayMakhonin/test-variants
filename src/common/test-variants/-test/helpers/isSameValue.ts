import type { Equals } from '../../types'
import type { TemplateValue } from '../types'
import { InstanceValue } from './InstanceValue'

/**
 * Whether a run should take two values of an arg for the same: numbers and plain objects by their content, but an object of
 * a class only as itself, or if equals says so
 */
export function isSameValue(
  a: TemplateValue,
  b: TemplateValue,
  equals: null | undefined | Equals,
): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') {
    return a === b
  }
  const isPlain = !(a instanceof InstanceValue || b instanceof InstanceValue)
  return a === b || (isPlain && a.value === b.value) || !!equals?.(a, b)
}
