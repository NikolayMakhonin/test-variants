import { type Random, randomInt } from '@flemist/simple-utils'
import { TEST_DURATION_MAX } from '../constants'
import type { StressTestArgs } from '../types'
import { generateBoolean } from './primitives'

const COUNT_MAX = 3

/**
 * Picks how long the async callbacks of a run last. With several values, the callbacks of a test can end before those of a
 * test that has failed earlier
 */
export function generateCallbackDurations(
  rnd: Random,
  options: StressTestArgs,
): number[] {
  if (!generateBoolean(rnd, options.lastingCallbacks)) {
    return [0]
  }
  const count = randomInt(rnd, 1, COUNT_MAX + 1)
  // With 0 as the only duration, no callback would last
  const durationMin = count === 1 ? 1 : 0
  return Array.from({ length: count }, () =>
    randomInt(rnd, durationMin, TEST_DURATION_MAX + 1),
  )
}
