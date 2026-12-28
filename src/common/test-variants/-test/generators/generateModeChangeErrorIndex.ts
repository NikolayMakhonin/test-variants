import { type Random, randomBoolean } from '@flemist/simple-utils'
import type { StressTestArgs } from '../types'
import { generateBoolean, generateCount } from './primitives'

// Chosen by a measurement of how often the randomized test finds a defect put into the library. Two defects showed only
// after the first call. The test found them about as often with 1, 3, and 6, half as often with 12, and never with 0
const ERROR_INDEX_MAX = 3

/**
 * Picks which call of onModeChange throws, or null when none does. It is rarely the first call, because its error leaves
 * the run without any test. The run can also end before the call
 */
export function generateModeChangeErrorIndex(
  rnd: Random,
  options: StressTestArgs,
): number | null {
  return generateBoolean(rnd, options.withCallbackErrors) && randomBoolean(rnd)
    ? generateCount(rnd, ERROR_INDEX_MAX)
    : null
}
