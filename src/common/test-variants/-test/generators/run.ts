import { type Random, randomBoolean, randomItem } from '@flemist/simple-utils'
import type {
  GetSeedParams,
  ModeConfig,
  ModeType,
  ParallelOptions,
  TestVariantsRunOptions,
} from '../../types'
import {
  ITERATIONS_SYNC,
  LIMIT_RANDOM_MODE_DEFAULT,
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
  const isParallel = getParallelLimit(parallel) > 1
  const runOptions: TestVariantsRunOptions<TestArgs> = {
    GC_Iterations: generateGC(rnd, isParallel),
    GC_IterationsAsync: generateGC(rnd, isParallel),
    GC_Interval: generateGC(rnd, isParallel),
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

/**
 * Generates one of the options GC_Iterations, GC_IterationsAsync, and GC_Interval. With a small value, the run waits for
 * the garbage collection between its tests. After its first wait, a sync run goes on as an async one
 */
function generateGC(
  rnd: Random,
  isParallel: boolean,
): null | undefined | number {
  if (isParallel) {
    // The run looks at its time limits before such a wait, and RunModel looks at them after it. In a parallel run, the
    // clock can move meanwhile
    return randomItem(rnd, [0, null, undefined])
  }
  // With the iterations of three sync tests, a sync run makes some tests before its first wait
  return randomItem(rnd, [0, 1, 3 * ITERATIONS_SYNC, null, undefined])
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
  return {
    replay: generateBoolean(rnd, withLog),
    start: generateBoolean(rnd, withLog),
    progress:
      generateBoolean(rnd, withLog) && generateBoundaryInt(rnd, TIME_MAX),
    completed: generateBoolean(rnd, withLog),
    error: generateBoolean(rnd, withLog),
    modeChange: generateBoolean(rnd, withLog),
    debug: generateBoolean(rnd, withLog),
  }
}
