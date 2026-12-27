import { formatAny, type Random, randomBoolean } from '@flemist/simple-utils'
import type {
  StressTestArgs,
  Template,
  TemplateArray,
  TemplateFunc,
  TemplateValue,
  TestArgs,
} from '../types'
import { generateCount } from './primitives'

/** Generates a template with args of two kinds, static arrays and functions. Rarely, it has no args or no variants */
export function generateTemplate(
  rnd: Random,
  options: StressTestArgs,
): Template {
  const argsCount = generateCount(rnd, options.argsCountMax)
  const argKeys = Array.from({ length: argsCount }, (_, i) => `arg${i}`)
  const template: Template = {}
  for (let i = 0; i < argsCount; i++) {
    const argType =
      options.argType ?? (randomBoolean(rnd) ? 'static' : 'dynamic')
    template[argKeys[i]] =
      argType === 'static'
        ? generateArgValues(rnd, options)
        : generateDynamicArg(rnd, options, argKeys, i)
  }
  return Object.freeze(template)
}

/**
 * Generates the values of an arg: the numbers from 0 up, or the same numbers down to 0, each as it is or in an object.
 * No two of them are equal, so the args of a test show exactly which variant it runs, also the one that should fail
 */
function generateArgValues(
  rnd: Random,
  options: StressTestArgs,
): TemplateArray {
  const count = generateCount(rnd, options.argValuesCountMax)
  const isReversed = randomBoolean(rnd)
  const values: TemplateValue[] = []
  for (let i = 0; i < count; i++) {
    const value = isReversed ? count - 1 - i : i
    const valueType =
      options.argValueType ?? (randomBoolean(rnd) ? 'primitive' : 'object')
    values.push(valueType === 'primitive' ? value : Object.freeze({ value }))
  }
  return Object.freeze(values)
}

// The probability that a template function has no values for an odd sum of the args before its own. Chosen by a
// measurement of how often the randomized test finds a defect put into the library. A defect that made the mode backward
// skip variants was found 2.6 times as often with 0.3 as with 0, and not measurably more often with 0.5 and 0.7. The
// other defects were found as often with 0.3 as with 0, and 1.6% less often with 0.5
const EMPTY_PROBABILITY = 0.3

/**
 * Generates a template function that gives one of two arrays, by the values of all args before its own.
 * It should get exactly these args, so it throws when it lacks one of them, or gets its own arg or a later one
 */
function generateDynamicArg(
  rnd: Random,
  options: StressTestArgs,
  argKeys: readonly string[],
  argIndex: number,
): TemplateFunc {
  const valuesOfEven = generateArgValues(rnd, options)
  // Only this array is often empty. The first arg has no args before it, so it always takes the other one, and a template
  // without values for its first arg has no variants
  const valuesOfOdd = randomBoolean(rnd, EMPTY_PROBABILITY)
    ? Object.freeze([])
    : generateArgValues(rnd, options)
  return function dynamicArg(args: Partial<TestArgs>): TemplateArray {
    let sum = 0
    for (let i = 0, len = argKeys.length; i < len; i++) {
      const value = args[argKeys[i]]
      const isBefore = i < argIndex
      if ((value != null) !== isBefore) {
        throw new Error(
          `[test][dynamicArg] the template function of ${argKeys[argIndex]} got ${formatAny(value)} for ${argKeys[i]}`,
        )
      }
      if (value != null) {
        sum += typeof value === 'object' ? value.value : value
      }
    }
    return sum % 2 === 0 ? valuesOfEven : valuesOfOdd
  }
}
