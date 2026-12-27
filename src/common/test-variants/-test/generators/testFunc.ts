import { type Random, randomBoolean, randomInt } from '@flemist/simple-utils'
import {
  ABORT_TESTS_MAX,
  TEST_DURATION_LONG,
  TEST_DURATION_MAX,
} from '../constants'
import type { StressTestArgs } from '../types'
import { generateBoolean } from './primitives'

/**
 * Picks the indexes of the variants that fail. errorVariantIndex sets the first of them, and the others are random. A
 * random index can repeat an earlier one, so there can be fewer than the picked count
 */
export function generateErrorVariantIndexes(
  rnd: Random,
  options: StressTestArgs,
  variantsCount: number,
): number[] {
  const { errorVariantIndex, errorVariantsCountMax } = options
  if (variantsCount === 0 || errorVariantIndex === 'none') {
    return []
  }
  const indexFirst =
    errorVariantIndex === 'last'
      ? variantsCount - 1
      : (errorVariantIndex ?? randomInt(rnd, 0, variantsCount))
  const indexes = new Set([indexFirst])
  const count = randomInt(rnd, 1, errorVariantsCountMax + 1)
  for (let i = 1; i < count; i++) {
    indexes.add(randomInt(rnd, 0, variantsCount))
  }
  return [...indexes]
}

// The probability that a duration is longer than every timeout. Chosen by a measurement of how often the randomized test
// finds a defect put into the library. The 32 defects around timeouts were found 1.2 times as often with 0.3 as with 0.1.
// With 0.9, it missed 3 of them, which need a test that ends by itself after its timeout. The other defects were found
// as often with each value
const LONG_PROBABILITY = 0.3

/**
 * Picks how long the async tests of a run take. With several values, parallel tests end in another order than they began.
 * With more than 1 ms, the clock can jump over the moment when a time limit ends
 */
export function generateTestDurations(
  rnd: Random,
  options: StressTestArgs,
): number[] {
  if (!generateBoolean(rnd, options.withDelay)) {
    return [0]
  }
  const count = randomInt(rnd, 1, options.testDurationsCountMax + 1)
  // With 0 as the only duration, the run would have no delays
  const durationMin = count === 1 ? 1 : 0
  return Array.from({ length: count }, () =>
    randomBoolean(rnd, LONG_PROBABILITY)
      ? TEST_DURATION_LONG
      : randomInt(rnd, durationMin, TEST_DURATION_MAX + 1),
  )
}

/** When the run is aborted from outside: at the start or at the end of the test with the index `tests` */
export type AbortMoment = {
  tests: number
  place: 'start' | 'end'
}

/** Picks the moment of an abort from outside, or null for a run without it. The run can also end before this moment */
export function generateAbortMoment(
  rnd: Random,
  options: StressTestArgs,
): AbortMoment | null {
  return generateBoolean(rnd, options.withAbort)
    ? {
        tests: randomInt(rnd, 0, ABORT_TESTS_MAX + 1),
        place: randomBoolean(rnd) ? 'start' : 'end',
      }
    : null
}
