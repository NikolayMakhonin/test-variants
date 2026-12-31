import type { TemplateValue } from '../types'
import { InstanceValue } from './InstanceValue'

/** Whether two values are of one kind, numbers, plain objects, or objects of the class, and hold the same number */
export function isSameContent(a: TemplateValue, b: TemplateValue): boolean {
  if (typeof a !== 'object' || typeof b !== 'object') {
    return a === b
  }
  const isSameKind = a instanceof InstanceValue === b instanceof InstanceValue
  return isSameKind && a.value === b.value
}
