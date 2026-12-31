import {
  deepEqualJsonLike,
  formatAny,
  type Random,
  randomBoolean,
  randomItem,
} from '@flemist/simple-utils'
import type {
  FindBestErrorOptions,
  LimitArgOnError,
  LimitArgOnErrorOptions,
} from '../../types'
import type { StressTestArgs, Template } from '../types'
import { generateBoolean, generateOptional } from './primitives'

function generateLimitArgOnError(
  rnd: Random,
  options: GenerateFindBestErrorOptions,
  template: Template,
): null | undefined | boolean | LimitArgOnError {
  const limitArgOnError =
    options.limitArgOnError ?? randomItem(rnd, [false, true, 'func'] as const)
  return limitArgOnError === 'func'
    ? generateLimitArgOnErrorFunc(rnd, template)
    : generateOptional(rnd, limitArgOnError, false)
}

/**
 * Generates a function that limits some of the args. It throws when it gets anything else than LimitArgOnErrorOptions
 * promises
 */
function generateLimitArgOnErrorFunc(
  rnd: Random,
  template: Template,
): LimitArgOnError {
  const limitedArgs = Object.keys(template).filter(() => randomBoolean(rnd))
  return function limitArgOnError(options: LimitArgOnErrorOptions): boolean {
    const { name, values, maxValueIndex } = options
    const argTemplate = template[name]
    // The run asks only if there are values after maxValueIndex
    if (
      (typeof argTemplate !== 'function' &&
        !deepEqualJsonLike(values, argTemplate)) ||
      !(
        Number.isInteger(maxValueIndex) &&
        maxValueIndex >= 0 &&
        maxValueIndex < values.length - 1
      )
    ) {
      throw new Error(`[test][limitArgOnError] gets ${formatAny(options)}`)
    }
    return limitedArgs.includes(name)
  }
}

type GenerateFindBestErrorOptions = Pick<
  StressTestArgs,
  | 'findBestError'
  | 'limitArgOnError'
  | 'includeErrorVariant'
  | 'dontThrowIfError'
>

/** Generates the options of the search for the best error, or nothing for a run without this search */
export function generateFindBestErrorOptions(
  rnd: Random,
  options: GenerateFindBestErrorOptions,
  template: Template,
): null | undefined | FindBestErrorOptions {
  if (!generateBoolean(rnd, options.findBestError)) {
    return generateOptional(rnd, null, null)
  }
  return {
    limitArgOnError: generateLimitArgOnError(rnd, options, template),
    includeErrorVariant: generateOptional(
      rnd,
      generateBoolean(rnd, options.includeErrorVariant),
      false,
    ),
    dontThrowIfError: generateOptional(
      rnd,
      generateBoolean(rnd, options.dontThrowIfError),
      false,
    ),
  }
}
