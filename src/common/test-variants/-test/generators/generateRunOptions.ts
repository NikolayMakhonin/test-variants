import { type Random, randomBoolean, randomItem } from '@flemist/simple-utils'
import type {
  GetSeedParams,
  ModeConfig,
  ModeType,
  ParallelOptions,
} from '../../types'
import { ITERATIONS_SYNC } from '../constants'
import { deepFreezeJsonLike } from '../helpers/deepFreezeJsonLike'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { RunOptions, StressTestArgs, Template, TestArgs } from '../types'
import { generateFindBestErrorOptions } from './generateFindBestErrorOptions'
import {
  generateBoolean,
  generateBoundaryInt,
  generateCount,
  generateLimit,
  generateOptional,
} from './primitives'

const MODE_TYPES: readonly ModeType[] = ['forward', 'backward', 'random']

// With 3 or 30 in place of any of these three, the randomized test finds a defect put into the library about as often, by a
// measurement
const PARALLEL_MAX = 10
const LIMIT_TIME_MAX = 10
/** The option limitTests of a run that would never end without it */
const LIMIT_RANDOM_MODE_DEFAULT = 10

/** Generates the options of a run, except its log, its callbacks, its abortSignal, and its clocks */
export function generateRunOptions(
  rnd: Random,
  options: StressTestArgs,
  template: Template,
  variantsCount: number,
): RunOptions {
  const withTimeLimits = generateBoolean(rnd, options.withTimeLimits)
  let limitTests = randomBoolean(rnd) ? generateLimit(rnd, variantsCount) : null

  const modes: ModeConfig[] = []
  const modesCount = generateCount(rnd, options.modesCountMax)
  for (let i = 0; i < modesCount; i++) {
    modes.push(
      generateMode(
        rnd,
        options,
        variantsCount,
        withTimeLimits,
        limitTests != null,
      ),
    )
  }
  // Random modes alone end only by a limit. Without any mode, the run takes the mode forward, which ends by itself
  if (
    limitTests == null &&
    modes.length > 0 &&
    modes.every(o => o.mode === 'random')
  ) {
    limitTests = LIMIT_RANDOM_MODE_DEFAULT
  }

  const parallel = generateParallel(rnd, options)
  const timeout = generateBoolean(rnd, options.withTimeout)
    ? generateTimeout(rnd)
    : generateOptional(rnd, null, null)
  const isParallel = getParallelLimit(parallel) > 1
  // While a parallel run waits, its tests can end. So only without such waits, enough of them run at the same time to
  // check their number
  const valuesOfGC = isParallel && randomBoolean(rnd) ? [0] : VALUES_OF_GC
  const runOptions: RunOptions = {
    GC_Iterations: randomItem(rnd, valuesOfGC),
    GC_IterationsAsync: randomItem(rnd, valuesOfGC),
    GC_Interval: randomItem(rnd, valuesOfGC),
    timeout,
    parallel,
    cycles: generateOptional(rnd, generateCount(rnd, options.cyclesMax), 1),
    getSeed: generateGetSeed(rnd, options),
    iterationModes:
      modes.length > 0 ? modes : randomItem(rnd, [modes, null, undefined]),
    findBestError: generateFindBestErrorOptions(rnd, options, template),
    limitTests: generateOptional(rnd, limitTests, null),
    limitTime: generateLimitTime(rnd, withTimeLimits),
  }
  deepFreezeJsonLike(runOptions)
  return runOptions
}

function generateMode(
  rnd: Random,
  options: StressTestArgs,
  variantsCount: number,
  withTimeLimits: boolean,
  isRunLimited: boolean,
): ModeConfig {
  const mode = options.modeType ?? randomItem(rnd, MODE_TYPES)
  const limitTime = generateLimitTime(rnd, withTimeLimits)
  if (mode === 'random') {
    // Without a limit of its own, a random mode goes on until the run reaches its limit
    const isLimited = !isRunLimited || randomBoolean(rnd)
    const limitTests = isLimited ? generateLimit(rnd, variantsCount) : null
    return {
      mode,
      nearBestError: generateOptional(rnd, randomBoolean(rnd), false),
      limitTests: generateOptional(rnd, limitTests, null),
      limitTime,
    }
  }
  const cycles = generateCount(rnd, options.modeCyclesMax)
  const attemptsPerVariant = generateCount(rnd, options.modeAttemptsMax)
  const limitTests = randomBoolean(rnd)
    ? generateLimit(rnd, variantsCount * cycles * attemptsPerVariant)
    : null
  return {
    mode,
    cycles: generateOptional(rnd, cycles, 1),
    attemptsPerVariant: generateOptional(rnd, attemptsPerVariant, 1),
    limitTests: generateOptional(rnd, limitTests, null),
    limitTime,
  }
}

function generateLimitTime(
  rnd: Random,
  withTimeLimits: boolean,
): null | undefined | number {
  const limitTime = withTimeLimits
    ? generateBoundaryInt(rnd, LIMIT_TIME_MAX)
    : 0
  return generateOptional(rnd, limitTime === 0 ? null : limitTime, null)
}

function generateParallel(
  rnd: Random,
  options: StressTestArgs,
): null | undefined | number | boolean | ParallelOptions {
  const parallel =
    options.parallel ??
    (randomBoolean(rnd)
      ? randomBoolean(rnd)
      : generateBoundaryInt(rnd, PARALLEL_MAX))
  const count = generateOptional(rnd, parallel, false)
  const sequentialOnError = generateBoolean(rnd, options.sequentialOnError)
  return !sequentialOnError && randomBoolean(rnd)
    ? count
    : {
        count,
        sequentialOnError: generateOptional(rnd, sequentialOnError, false),
      }
}

// A test of up to TEST_DURATION_MAX can exceed only the first two, and a test of TEST_DURATION_LONG exceeds all
const TIMEOUTS: readonly number[] = [1, 2, 4, 150]

/** Generates the option timeout: a number, or a function that gives different timeouts, or none, to the variants */
function generateTimeout(rnd: Random): RunOptions['timeout'] {
  const timeoutOfEven = randomItem(rnd, TIMEOUTS)
  const timeoutOfOdd = randomItem(rnd, [...TIMEOUTS, null, undefined])
  function timeout(args: TestArgs): null | undefined | number {
    let sum = 0
    for (const value of Object.values(args)) {
      sum += typeof value === 'object' ? value.value : value
    }
    return sum % 2 === 0 ? timeoutOfEven : timeoutOfOdd
  }
  return randomBoolean(rnd) ? timeoutOfEven : timeout
}

/**
 * The values of the options GC_Iterations, GC_IterationsAsync, and GC_Interval. With 1, the run waits for other events
 * between its tests, and after its first wait, a sync run goes on as an async one. With the iterations of three sync
 * tests, a sync run makes some tests before that. With the defaults, the run waits after each async test, because of
 * ITERATIONS_ASYNC
 */
const VALUES_OF_GC: readonly (null | undefined | number)[] = [
  0,
  1,
  3 * ITERATIONS_SYNC,
  null,
  undefined,
]

/**
 * Generates a function that gives the count of the tests before as the seed. It throws when it is not called once for
 * each test
 */
function generateGetSeed(
  rnd: Random,
  options: StressTestArgs,
): null | undefined | ((params: GetSeedParams) => number) {
  if (!generateBoolean(rnd, options.withSeed)) {
    return generateOptional(rnd, null, null)
  }
  let calls = 0
  return function getSeed({ tests }: GetSeedParams): number {
    if (tests !== calls) {
      throw new Error(
        `[test][getSeed] gets the count of tests ${tests}; expected: ${calls}`,
      )
    }
    calls++
    return tests
  }
}
