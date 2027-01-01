import { type Random, randomBoolean } from '@flemist/simple-utils'
import { PROGRESS_INTERVAL_DEFAULT, TEST_DURATION_LONG } from '../constants'
import type { LogOptions, StressTestArgs } from '../types'
import {
  generateBoolean,
  generateBoundaryInt,
  generateOptional,
} from './primitives'

// With 3 or 30 in place of 10, the randomized test finds a defect put into the library about as often, by a measurement
const PROGRESS_INTERVAL_MAX = 10
/**
 * How many times longer the interval is in a run with tests of TEST_DURATION_LONG. Such a test then sees up to 13 messages.
 * Without this factor, it saw up to 260, and a few runs in a million took many minutes in WebKit
 */
const LONG_FACTOR = 20

/** Generates the option `log` of a run. testDurations is how long its tests take */
export function generateLogOptions(
  rnd: Random,
  options: StressTestArgs,
  testDurations: readonly number[],
): LogOptions {
  const isLong = testDurations.includes(TEST_DURATION_LONG)
  return (
    generateBoolean(rnd, options.withLog) && {
      progressInterval: generateOptional(
        rnd,
        generateProgressInterval(rnd, isLong),
        PROGRESS_INTERVAL_DEFAULT,
      ),
      debug: generateOptional(rnd, randomBoolean(rnd), false),
    }
  )
}

/** Picks the default, Infinity, or mostly a small number. The first two come about as often as each of 1, 2, and 3 */
function generateProgressInterval(rnd: Random, isLong: boolean): number {
  if (randomBoolean(rnd, 0.2)) {
    return PROGRESS_INTERVAL_DEFAULT
  }
  if (randomBoolean(rnd, 0.2)) {
    return Infinity
  }
  return (
    (1 + generateBoundaryInt(rnd, PROGRESS_INTERVAL_MAX - 1)) *
    (isLong ? LONG_FACTOR : 1)
  )
}
