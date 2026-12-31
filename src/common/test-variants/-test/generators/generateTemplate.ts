import {
  formatAny,
  type Random,
  randomBoolean,
  randomItem,
} from '@flemist/simple-utils'
import { InstanceValue } from '../helpers/InstanceValue'
import type {
  ObjectValue,
  StressTestArgs,
  Template,
  TemplateArray,
  TemplateFunc,
  TemplateValue,
  TestArgs,
} from '../types'
import { generateBoolean, generateCount } from './primitives'

type GenerateTemplateOptions = Pick<
  StressTestArgs,
  | 'argType'
  | 'argValueType'
  | 'withNewObjects'
  | 'argsCountMax'
  | 'argValuesCountMax'
>

/** Generates a template with args of two kinds, static arrays and functions. Rarely, it has no args or no variants */
export function generateTemplate(
  rnd: Random,
  options: GenerateTemplateOptions,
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

const VALUE_TYPES = ['primitive', 'plain', 'instance'] as const

/**
 * Generates the values of an arg: the numbers from 0 up, or the same numbers down to 0, each as it is or in an object.
 * No two of them are equal, so the args of a test show exactly which variant it runs, also the one that should fail
 */
function generateArgValues(
  rnd: Random,
  options: GenerateTemplateOptions,
): TemplateArray {
  const count = generateCount(rnd, options.argValuesCountMax)
  const isReversed = randomBoolean(rnd)
  const values: TemplateValue[] = []
  for (let i = 0; i < count; i++) {
    const value = isReversed ? count - 1 - i : i
    const valueType = options.argValueType ?? randomItem(rnd, VALUE_TYPES)
    values.push(
      valueType === 'primitive' ? value : createObject(value, valueType),
    )
  }
  return Object.freeze(values)
}

function createObject(
  value: number,
  valueType: 'plain' | 'instance',
): ObjectValue {
  return valueType === 'instance'
    ? new InstanceValue(value)
    : Object.freeze({ value })
}

// The probability that a template function has no values for an odd sum of the args before its own. Chosen by a
// measurement of how often the randomized test finds a defect put into the library. A defect that made the mode backward
// skip variants was found 2.6 times as often with 0.3 as with 0, and not measurably more often with 0.5 and 0.7. The
// other defects were found as often with 0.3 as with 0, and 1.6% less often with 0.5
const EMPTY_PROBABILITY = 0.3

/**
 * Generates a template function that gives one of two arrays, by the values of all args before its own. The objects in
 * the arrays are the same at each call, or made anew.
 * The function should get exactly the args before its own, so it throws when it lacks one of them, or gets its own arg or
 * a later one
 */
function generateDynamicArg(
  rnd: Random,
  options: GenerateTemplateOptions,
  argKeys: readonly string[],
  argIndex: number,
): TemplateFunc {
  const valuesOfEven = generateArgValues(rnd, options)
  // Only this array is often empty. The first arg has no args before it, so it always takes the other one, and a template
  // without values for its first arg has no variants
  const valuesOfOdd = randomBoolean(rnd, EMPTY_PROBABILITY)
    ? Object.freeze([])
    : generateArgValues(rnd, options)
  const withNewObjects = generateBoolean(rnd, options.withNewObjects)
  return function dynamicArg(args: TestArgs): TemplateArray {
    const entries: [string, TemplateValue | undefined][] = Object.entries(args)
    const isExact =
      entries.length === argIndex &&
      entries.every(([key, value], i) => key === argKeys[i] && value != null)
    if (!isExact) {
      throw new Error(
        `[test][dynamicArg] the template function of ${argKeys[argIndex]} got the args ${formatAny(args)}`,
      )
    }
    let sum = 0
    for (const value of Object.values(args)) {
      sum += typeof value === 'object' ? value.value : value
    }
    const values = sum % 2 === 0 ? valuesOfEven : valuesOfOdd
    return withNewObjects
      ? values.map(o =>
          typeof o === 'object'
            ? createObject(
                o.value,
                o instanceof InstanceValue ? 'instance' : 'plain',
              )
            : o,
        )
      : values
  }
}
