import { formatAny, type Random } from '@flemist/simple-utils'
import type { Equals } from '../../types'
import type { StressTestArgs, TemplateValue } from '../types'
import { generateBoolean, generateOptional } from './primitives'

/** Compares two objects of a template. It throws for any other value, because a run should compare all others itself */
function equals(a: null | TemplateValue, b: null | TemplateValue): boolean {
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a == null ||
    b == null
  ) {
    throw new Error(
      `[test][equals] gets ${formatAny([a, b])}; expected: two objects`,
    )
  }
  return a.value === b.value
}

/** Generates the option equals: a function for which two objects with the same number are the same, or nothing */
export function generateEquals(
  rnd: Random,
  options: Pick<StressTestArgs, 'withEquals'>,
): null | undefined | Equals {
  return generateBoolean(rnd, options.withEquals)
    ? equals
    : generateOptional(rnd, null, null)
}
