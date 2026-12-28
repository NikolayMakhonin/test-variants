import { Random } from '@flemist/simple-utils'
import { getVariants, type Variant } from '../helpers/getVariants'
import { isLogEnabled } from '../helpers/log'
import type {
  LogOptions,
  RunOptions,
  StressTestArgs,
  Template,
  TestStep,
} from '../types'
import { type AbortMoment, generateAbortMoment } from './generateAbortMoment'
import {
  type CallbackTypes,
  generateCallbackTypes,
} from './generateCallbackTypes'
import { generateErrorSteps } from './generateErrorSteps'
import { generateErrorVariantIndexes } from './generateErrorVariantIndexes'
import { generateLogOptions } from './generateLogOptions'
import { generateModeChangeErrorIndex } from './generateModeChangeErrorIndex'
import { generateRunOptions } from './generateRunOptions'
import { generateTemplate } from './generateTemplate'
import { generateTestDurations } from './generateTestDurations'
import { generateBoolean, generateBoundaryInt } from './primitives'

/** Everything that the generators choose for one run of the library */
export type TestCase = {
  /** Whether the tests are async. With null, every second one is */
  isAsync: boolean | null
  /**
   * How long the tests take, in milliseconds of the clock: the first test the first value, the next one the next value, and
   * after the last value from the first one again. With 0, an async test ends in a microtask. The sync tests of a parallel
   * run take no time
   */
  testDurations: readonly number[]
  /** Whether an async test ends at once when its signal aborts. The others ignore the signal */
  isAbortable: boolean
  /** When the run is aborted from outside, or null when it is not */
  abortMoment: AbortMoment | null
  template: Template
  /** All variants of the template, in the order of the mode forward */
  variants: readonly Variant[]
  /** The variants that fail */
  errorVariantIndexes: readonly number[]
  /** How often such a variant passes before each of its errors */
  retriesToError: number
  /** What throws in a failing test: the test itself, a callback around it, or both */
  errorSteps: readonly TestStep[]
  /** Which call of onModeChange throws, by its index, or null when none does */
  modeChangeErrorIndex: number | null
  callbackTypes: CallbackTypes
  runOptions: RunOptions
  logOptions: LogOptions
}

export function generateTestCase(options: StressTestArgs): TestCase {
  const rnd = new Random(options.seed)
  const template = generateTemplate(rnd, options)
  const variants = getVariants(template)
  const testDurations = generateTestDurations(rnd, options)
  const runOptions = generateRunOptions(rnd, options, template, variants.length)
  const callbackTypes = generateCallbackTypes(rnd, options)
  const logOptions = generateLogOptions(rnd, options)
  return {
    isAsync: options.async,
    testDurations,
    // The run does not wait for a test that has exceeded its timeout. A test that ignored its signal would go on then, and
    // the checks would count it as still running
    isAbortable:
      runOptions.timeout != null ||
      generateBoolean(rnd, options.abortableTests),
    abortMoment: generateAbortMoment(rnd, options),
    template,
    variants,
    errorVariantIndexes: generateErrorVariantIndexes(
      rnd,
      options,
      variants.length,
    ),
    retriesToError: generateBoundaryInt(rnd, options.retriesToErrorMax),
    errorSteps: generateErrorSteps(rnd, options, callbackTypes),
    modeChangeErrorIndex: generateModeChangeErrorIndex(rnd, options),
    callbackTypes,
    runOptions,
    // When a run fails, the test repeats it with the whole log. Only progress stays the same, because the timer of its
    // messages changes the course of the run: while the run waits for other events, the clock moves on to this timer
    logOptions: isLogEnabled()
      ? { ...LOG_ALL, progress: logOptions.progress }
      : logOptions,
  }
}

const LOG_ALL: Omit<LogOptions, 'progress'> = {
  replay: true,
  start: true,
  completed: true,
  error: true,
  modeChange: true,
  debug: true,
}
