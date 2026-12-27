import { Random } from '@flemist/simple-utils'
import type { TestVariantsRunOptions } from '../../types'
import { getVariants, type Variant } from '../helpers/getVariants'
import { isLogEnabled } from '../log'
import type { LogOptions, StressTestArgs, Template, TestArgs } from '../types'
import {
  type CallbackTypes,
  generateCallbackTypes,
} from './generateCallbackTypes'
import { generateBoundaryInt } from './primitives'
import { generateLogOptions, generateRunOptions } from './run'
import { generateTemplate } from './template'
import { generateErrorVariantIndexes, generateTestDuration } from './testFunc'

/** Everything that the generators choose for one run of the library */
export type TestCase = {
  /** Whether the tests are async. With null, every second one is */
  isAsync: boolean | null
  /** How long each async test takes, in milliseconds of the clock. With 0, it ends in a microtask */
  testDuration: number
  template: Template
  /** All variants of the template, in the order of the mode forward */
  variants: readonly Variant[]
  /** The variants that fail */
  errorVariantIndexes: readonly number[]
  /** How often such a variant passes before each of its errors */
  retriesToError: number
  callbackTypes: CallbackTypes
  runOptions: TestVariantsRunOptions<TestArgs>
  logOptions: LogOptions
}

export function generateTestCase(options: StressTestArgs): TestCase {
  const rnd = new Random(options.seed)
  const template = generateTemplate(rnd, options)
  const variants = getVariants(template)
  return {
    isAsync: options.async,
    testDuration: generateTestDuration(rnd, options),
    template,
    variants,
    errorVariantIndexes: generateErrorVariantIndexes(
      rnd,
      options,
      variants.length,
    ),
    retriesToError: generateBoundaryInt(rnd, options.retriesToErrorMax),
    callbackTypes: generateCallbackTypes(rnd, options),
    runOptions: generateRunOptions(rnd, options, template, variants.length),
    // Last, because a repeat with the log takes no random values here
    logOptions: isLogEnabled() ? LOG_ALL : generateLogOptions(rnd, options),
  }
}

// When a run fails, the test repeats it with this log. The model logs each step then, so progress messages add nothing
const LOG_ALL: LogOptions = {
  replay: true,
  start: true,
  progress: false,
  completed: true,
  error: true,
  modeChange: true,
  debug: true,
}
