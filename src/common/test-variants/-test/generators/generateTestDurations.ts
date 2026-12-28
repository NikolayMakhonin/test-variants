import { type Random, randomBoolean, randomInt } from '@flemist/simple-utils'
import { TEST_DURATION_LONG, TEST_DURATION_MAX } from '../constants'
import type { StressTestArgs } from '../types'
import { generateBoolean } from './primitives'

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
