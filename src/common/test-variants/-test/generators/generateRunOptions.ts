import { type Random, randomBoolean, randomItem } from '@flemist/simple-utils'
import type {
  GetSeedParams,
  ModeConfig,
  ModeType,
  ParallelOptions,
} from '../../types'
import { canModeTest } from '../helpers/canModeTest'
import { deepFreezeJsonLike } from '../helpers/deepFreezeJsonLike'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { RunOptions, StressTestArgs, TestArgs } from '../types'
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
/**
 * The option limitTests of a run that could make more tests without it. A few runs in a million would make tens of
 * thousands, which takes many minutes in WebKit
 */
const TESTS_MAX = 600

/**
 * Generates the options of a run, except its log, its callbacks, its abortSignal, and its clocks. Takes those that decide
 * which variants the run has
 */
export function generateRunOptions(
  rnd: Random,
  options: StressTestArgs,
  variantsCount: number,
  variantsOptions: Pick<
    RunOptions,
    'equals' | 'findBestError' | 'saveErrorVariants'
  >,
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
  const cycles = generateCount(rnd, options.cyclesMax)
  limitTests ??= getNeededLimit(modes, variantsCount, cycles)

  const parallel = generateParallel(rnd, options)
  const timeout = generateBoolean(rnd, options.withTimeout)
    ? generateTimeout(rnd)
    : generateOptional(rnd, null, null)
  const runOptions: RunOptions = {
    ...variantsOptions,
    saveErrorVariants:
      variantsOptions.saveErrorVariants ??
      randomItem(rnd, [false, null, undefined]),
    yieldInterval: generateYieldInterval(rnd, getParallelLimit(parallel) > 1),
    timeout,
    parallel,
    cycles: generateOptional(rnd, cycles, 1),
    getSeed: generateGetSeed(rnd, options),
    iterationModes:
      modes.length > 0 ? modes : randomItem(rnd, [modes, null, undefined]),
    limitTests: generateOptional(rnd, limitTests, null),
    limitTime: generateLimitTime(rnd, withTimeLimits),
    dontPauseDebuggerOnError: generateOptional(rnd, randomBoolean(rnd), false),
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

/** Gives the option limitTests that a run needs to end at all, or in a reasonable time. null means that it needs none */
function getNeededLimit(
  modes: readonly ModeConfig[],
  variantsCount: number,
  cycles: number,
): number | null {
  // Random modes alone end only by a limit, or by the option `cycles`, which the run can lack. They are alone also if a 0
  // turns off each other mode. Without any mode, the run takes the mode forward, which ends by itself
  const isRandomOnly = modes.every(o => o.mode === 'random' || !canModeTest(o))
  if (modes.length > 0 && isRandomOnly) {
    return LIMIT_RANDOM_MODE_DEFAULT
  }
  return getTestsMax(modes, variantsCount, cycles) > TESTS_MAX
    ? TESTS_MAX
    : null
}

/**
 * Gives a count that the tests of a run without a limit never exceed. In the longest run, a mode makes one test in each of
 * its turns until it has completed its cycles, and in each round the other modes make as many tests as they can
 */
function getTestsMax(
  modes: readonly ModeConfig[],
  variantsCount: number,
  cycles: number,
): number {
  let roundsMax = 0
  let roundTestsMax = 0
  for (const mode of modes) {
    let turnTestsMax = Infinity
    if (mode.mode !== 'random') {
      turnTestsMax =
        variantsCount * (mode.cycles ?? 1) * (mode.attemptsPerVariant ?? 1)
      // The mode can find out in a turn without a test that it has completed its cycles
      roundsMax = Math.max(roundsMax, (turnTestsMax + 1) * cycles)
    }
    roundTestsMax += Math.min(turnTestsMax, mode.limitTests ?? Infinity)
  }
  return roundsMax * roundTestsMax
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

/** Generates the option yieldInterval, by which the run waits for other events between its tests. Infinity means never */
function generateYieldInterval(
  rnd: Random,
  isParallel: boolean,
): RunOptions['yieldInterval'] {
  // The default is so long that only a run with long tests reaches it
  const byDefault = randomItem(rnd, [1000, null, undefined])
  // While a parallel run waits, its tests can end. So half of these runs never wait. Only in them, enough tests run at the
  // same time to check their number
  const isOff = isParallel && randomBoolean(rnd)
  // With 1, the run waits after each test that takes time, and with 5, after some of them. Only simple tests check 0, with
  // which it waits after each test. A wait takes about 45 ms in WebKit, so 600 tests would take 27 s there
  return randomItem(rnd, isOff ? [Infinity] : [Infinity, 1, 5, byDefault])
}

/**
 * Generates a function that gives the index of the seed as the seed. It throws if the indexes do not come in order, each of
 * them once. Only the index 0 can come several times, because each test of a saved variant without a seed gets it, and then
 * the first test of the modes does too
 */
function generateGetSeed(
  rnd: Random,
  options: StressTestArgs,
): null | undefined | ((params: GetSeedParams) => number) {
  if (!generateBoolean(rnd, options.withSeed)) {
    return generateOptional(rnd, null, null)
  }
  let seedIndexLast = -1
  return function getSeed({ seedIndex }: GetSeedParams): number {
    const seedIndexNext = seedIndexLast + 1
    if (
      seedIndex !== seedIndexNext &&
      (seedIndex !== 0 || seedIndexLast !== 0)
    ) {
      throw new Error(
        `[test][getSeed] gets the seedIndex ${seedIndex}; expected: ${seedIndexNext}`,
      )
    }
    seedIndexLast = seedIndex
    return seedIndex
  }
}
