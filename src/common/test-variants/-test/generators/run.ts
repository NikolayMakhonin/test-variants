import { type Random, randomBoolean, randomItem } from '@flemist/simple-utils'
import type {
  GetSeedParams,
  ModeConfig,
  ModeType,
  ParallelOptions,
  TestVariantsLogType,
  TestVariantsRunOptions,
} from '../../types'
import {
  ITERATIONS_SYNC,
  LIMIT_RANDOM_MODE_DEFAULT,
  LOG_OPTIONS_DEFAULT,
  PARALLEL_MAX,
  TIME_MAX,
} from '../constants'
import { deepFreezeJsonLike } from '../helpers/deepFreezeJsonLike'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { LogOptions, StressTestArgs, Template, TestArgs } from '../types'
import { generateFindBestErrorOptions } from './findBestError'
import {
  generateBoolean,
  generateBoundaryInt,
  generateCount,
  generateLimit,
  generateOptional,
} from './primitives'

const MODE_TYPES: readonly ModeType[] = ['forward', 'backward', 'random']

/** Generates the options of a run, without those that variants.ts sets for its checks */
export function generateRunOptions(
  rnd: Random,
  options: StressTestArgs,
  template: Template,
  variantsCount: number,
  testDurations: readonly number[],
): TestVariantsRunOptions<TestArgs> {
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
  // A timeout can also end one of two tests that began together
  const isInStep = new Set(testDurations).size === 1 && timeout == null
  const valuesOfGC = getValuesOfGC(isParallel, isInStep)
  const runOptions: TestVariantsRunOptions<TestArgs> = {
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
    const isLimited = !isRunLimited || randomBoolean(rnd, 0.8)
    const limitTests = isLimited ? generateLimit(rnd, variantsCount) : null
    return {
      mode,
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
  const limitTime = withTimeLimits ? generateBoundaryInt(rnd, TIME_MAX) : 0
  return generateOptional(rnd, limitTime === 0 ? null : limitTime, null)
}

function generateParallel(
  rnd: Random,
  options: StressTestArgs,
): null | undefined | number | boolean | ParallelOptions {
  const parallel =
    options.parallel ??
    (randomBoolean(rnd, 0.25)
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
function generateTimeout(
  rnd: Random,
): TestVariantsRunOptions<TestArgs>['timeout'] {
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
 * Gives the values for the options GC_Iterations, GC_IterationsAsync, and GC_Interval. With a small value, the run waits
 * for the garbage collection between its tests. After its first wait, a sync run goes on as an async one.
 * isInStep says whether the parallel tests that begin together also end together
 */
function getValuesOfGC(
  isParallel: boolean,
  isInStep: boolean,
): readonly (null | undefined | number)[] {
  if (!isParallel) {
    // With the iterations of three sync tests, a sync run makes some tests before its first wait
    return [0, 1, 3 * ITERATIONS_SYNC, null, undefined]
  }
  // The run looks at its time limits before such a wait, and RunModel looks at them after it. So no test may run during
  // the wait, because the clock can move on to its end then. By default, the wait comes after an async test, because of
  // ITERATIONS_ASYNC. When the tests are in step, the others have ended by then too
  return isInStep ? [0, null, undefined] : [0]
}

/** Generates a function that gives the count of the tests before as the seed. It throws when it is not called once for each test */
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

/** Generates what the log of a run shows */
export function generateLogOptions(
  rnd: Random,
  options: StressTestArgs,
): LogOptions {
  const { withLog } = options
  function generateSwitch(
    type: Exclude<TestVariantsLogType, 'progress'>,
  ): null | undefined | boolean {
    const isEnabled = generateBoolean(rnd, withLog)
    return generateOptional(rnd, isEnabled, LOG_OPTIONS_DEFAULT[type])
  }
  const progressDefault = LOG_OPTIONS_DEFAULT.progress
  // The default comes as often as each of 0, 1, and 2
  const interval = randomBoolean(rnd, 0.2)
    ? progressDefault
    : generateBoundaryInt(rnd, TIME_MAX)
  const progress = generateBoolean(rnd, withLog) && interval
  return {
    replay: generateSwitch('replay'),
    start: generateSwitch('start'),
    progress: generateOptional(rnd, progress, progressDefault),
    completed: generateSwitch('completed'),
    error: generateSwitch('error'),
    modeChange: generateSwitch('modeChange'),
    debug: generateSwitch('debug'),
  }
}
