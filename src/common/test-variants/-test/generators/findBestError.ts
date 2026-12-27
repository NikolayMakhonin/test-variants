import {
  deepEqualJsonLike,
  Random,
  randomBoolean,
  randomInt,
} from '@flemist/simple-utils'
import type { StressTestArgs, Template, TemplateValue } from '../types'
import type {
  LimitArgOnError,
  LimitArgOnErrorOptions,
  FindBestErrorOptions,
} from 'src/common'
import { generateBoolean } from './primitives'

/** Compares two values of a template. Unlike Object.is, it also takes two objects with the same value for equal */
function equals(a: TemplateValue, b: TemplateValue): boolean {
  return typeof a === 'object' && typeof b === 'object'
    ? a.value === b.value
    : a === b
}

function generateLimitArgOnErrorFunc(
  rnd: Random,
  template: Template,
  argKeys: readonly string[],
): LimitArgOnError {
  const result = randomBoolean(rnd)
  return function limitArgOnError(options: LimitArgOnErrorOptions): boolean {
    if (options == null || typeof options !== 'object') {
      throw new Error(
        `limitArgOnError: options must be object, got ${typeof options}`,
      )
    }
    if (!options.name) {
      throw new Error(
        `limitArgOnError: name must be not empty string, got ${typeof options.name}`,
      )
    }

    let argIndex = -1
    for (let i = 0, len = argKeys.length; i < len; i++) {
      if (argKeys[i] === options.name) {
        argIndex = i
        break
      }
    }
    if (argIndex < 0) {
      throw new Error(`limitArgOnError: unknown arg name "${options.name}"`)
    }

    if (!Array.isArray(options.values)) {
      throw new Error(
        `limitArgOnError: values must be array, got ${typeof options.values}`,
      )
    }
    if (options.values.length === 0) {
      throw new Error(`limitArgOnError: values must be non-empty array`)
    }

    const templateValues = template[options.name]
    if (typeof templateValues === 'function') {
      // Dynamic template - can't validate values statically
    } else {
      if (options.values.length !== templateValues.length) {
        throw new Error(
          `limitArgOnError: values.length ${options.values.length} !== template.length ${templateValues.length}`,
        )
      }
      for (let i = 0, len = options.values.length; i < len; i++) {
        if (!deepEqualJsonLike(options.values[i], templateValues[i])) {
          throw new Error(
            `limitArgOnError: values[${i}] mismatch with template`,
          )
        }
      }
    }

    if (options.maxValueIndex === void 0) {
      throw new Error(`limitArgOnError: options.maxValueIndex is missing`)
    }
    if (options.maxValueIndex !== null) {
      if (!Number.isInteger(options.maxValueIndex)) {
        throw new Error(
          `limitArgOnError: maxValueIndex must be integer, got ${options.maxValueIndex}`,
        )
      }
      if (options.maxValueIndex < 0) {
        throw new Error(
          `limitArgOnError: maxValueIndex must be non-negative, got ${options.maxValueIndex}`,
        )
      }
      if (options.maxValueIndex >= options.values.length) {
        // Если аргумент динамический, то это допустимо,
        // когда лимит больше текущего количества значений
        // throw new Error(
        //   `limitArgOnError: maxValueIndex ${options.maxValueIndex} >= values.length ${options.values.length}`,
        // )
      }
    }

    return result
  }
}

function generateLimitArgOnError(
  rnd: Random,
  options: StressTestArgs,
  template: Template,
  argKeys: readonly string[],
): boolean | LimitArgOnError {
  if (options.limitArgOnError === 'func') {
    return generateLimitArgOnErrorFunc(rnd, template, argKeys)
  }
  if (options.limitArgOnError != null) {
    return options.limitArgOnError
  }
  const choice = randomInt(rnd, 0, 3)
  if (choice === 0) {
    return false
  }
  if (choice === 1) {
    return true
  }
  return generateLimitArgOnErrorFunc(rnd, template, argKeys)
}

export function generateFindBestErrorOptions(
  rnd: Random,
  options: StressTestArgs,
  template: Template,
  argKeys: readonly string[],
): FindBestErrorOptions | undefined {
  const enabled = generateBoolean(rnd, options.findBestError)
  if (!enabled) {
    return void 0
  }
  return Object.freeze({
    equals: generateBoolean(rnd, options.withEquals) ? equals : void 0,
    limitArgOnError: generateLimitArgOnError(rnd, options, template, argKeys),
    includeErrorVariant: generateBoolean(rnd, options.includeErrorVariant),
    dontThrowIfError: generateBoolean(rnd, options.dontThrowIfError),
  })
}
