import { Random, randomInt } from '@flemist/simple-utils'
import { TEST_DURATION_MAX } from '../constants'
import type { SavedArgsChange } from '../helpers/changeSavedArgs'
import { findSavedVariantIndex } from '../helpers/findSavedVariantIndex'
import { getArgsWithoutTemplate } from '../helpers/getArgsWithoutTemplate'
import { getVariants, type Variant } from '../helpers/getVariants'
import { isLogEnabled } from '../helpers/log'
import type {
  LogOptions,
  RunOptions,
  SavedVariantIndexed,
  StressTestArgs,
  Template,
  TestStep,
} from '../types'
import { type AbortMoment, generateAbortMoment } from './generateAbortMoment'
import { generateCallbackDurations } from './generateCallbackDurations'
import {
  type CallbackTypes,
  generateCallbackTypes,
} from './generateCallbackTypes'
import { generateEquals } from './generateEquals'
import { generateErrorSteps } from './generateErrorSteps'
import { generateErrorVariantIndexes } from './generateErrorVariantIndexes'
import { generateFindBestErrorOptions } from './generateFindBestErrorOptions'
import { generateLogOptions } from './generateLogOptions'
import { generateModeChangeErrorIndex } from './generateModeChangeErrorIndex'
import { generateRunOptions } from './generateRunOptions'
import { generateSavedArgsChange } from './generateSavedArgsChange'
import { generateSavedVariants } from './generateSavedVariants'
import { generateSaveErrorVariantsOptions } from './generateSaveErrorVariantsOptions'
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
  /** What the store of the run holds, the newest variant first. A run without the option saveErrorVariants has no store */
  savedVariants: readonly SavedVariantIndexed[]
  /**
   * What the error of the run should name: each saved variant that has args without a template, and these args, such as
   * `the place 1: c, d`. If there is one, this error ends the run before its first test
   */
  argsWithoutTemplate: readonly string[]
  /** How long each save into the store takes, in milliseconds of the clock */
  saveDuration: number
  savedArgsChange: SavedArgsChange
  /**
   * All variants of the run, in the order of the mode forward. With extendTemplates, they also have the values that only the
   * saved variants have
   */
  variants: readonly Variant[]
  /** The variants that fail */
  errorVariantIndexes: readonly number[]
  /** How often such a variant passes before each of its errors */
  retriesToError: number
  /** What throws for a failing test: the test itself, the save of its variant, and the callbacks around it */
  errorSteps: readonly TestStep[]
  /** Which call of onModeChange throws, by its index, or null when none does */
  modeChangeErrorIndex: number | null
  callbackTypes: CallbackTypes
  /** How long the calls of async callbacks last, in the same way as testDurations. With 0, a call ends in a microtask */
  callbackDurations: readonly number[]
  /**
   * Whether a user stays in the debugger after each error of a test. The run then repeats its variant, unless the option
   * dontPauseDebuggerOnError is true
   */
  isDebugged: boolean
  runOptions: RunOptions
  logOptions: LogOptions
  /**
   * Gives the numbers of Math.random during the run. The library picks random variants by them, so the same args of the test
   * always make the same run, and a failure comes again when it is repeated
   */
  rndOfRun: Random
}

export function generateTestCase(options: StressTestArgs): TestCase {
  const rnd = new Random(options.seed)
  const template = generateTemplate(rnd, options)
  const equals = generateEquals(rnd, options)
  const findBestError = generateFindBestErrorOptions(rnd, options, template)
  const saveErrorVariants = generateSaveErrorVariantsOptions(rnd, options)
  const savedVariants = saveErrorVariants
    ? generateSavedVariants(rnd, options, template)
    : []
  const variants = getVariants(
    template,
    saveErrorVariants?.extendTemplates ? savedVariants : [],
    equals,
  )
  const testDurations = generateTestDurations(rnd, options)
  const runOptions = generateRunOptions(rnd, options, variants.length, {
    equals,
    findBestError,
    saveErrorVariants,
  })
  const callbackTypes = generateCallbackTypes(rnd, options)
  const logOptions = generateLogOptions(rnd, options, testDurations)
  const hasStore = !!saveErrorVariants
  return {
    isAsync: options.async,
    testDurations,
    isAbortable: generateBoolean(rnd, options.abortableTests),
    abortMoment: generateAbortMoment(rnd, options, callbackTypes, hasStore),
    template,
    savedVariants: savedVariants.map(o => ({
      ...o,
      variantIndex: findSavedVariantIndex(variants, o.args, equals),
    })),
    argsWithoutTemplate: getArgsWithoutTemplate(template, savedVariants),
    saveDuration: generateBoolean(rnd, options.withDelay)
      ? randomInt(rnd, 0, TEST_DURATION_MAX + 1)
      : 0,
    savedArgsChange: generateSavedArgsChange(
      rnd,
      options,
      Object.keys(template),
    ),
    variants,
    errorVariantIndexes: generateErrorVariantIndexes(
      rnd,
      options,
      variants.length,
    ),
    retriesToError: generateBoundaryInt(rnd, options.retriesToErrorMax),
    errorSteps: generateErrorSteps(rnd, options, callbackTypes, hasStore),
    modeChangeErrorIndex: generateModeChangeErrorIndex(rnd, options),
    callbackTypes,
    callbackDurations: generateCallbackDurations(rnd, options),
    isDebugged: generateBoolean(rnd, options.withDebugger),
    runOptions,
    // When a run fails, the test repeats it with the whole log. Only the interval of the progress messages stays the same,
    // because its timer changes the course of the run: while the run waits for other events, the clock moves on to this
    // timer. A run without a log has no such timer, as with Infinity
    logOptions: isLogEnabled()
      ? { ...(logOptions || { progressInterval: Infinity }), debug: true }
      : logOptions,
    rndOfRun: rnd.nextRandom(),
  }
}
