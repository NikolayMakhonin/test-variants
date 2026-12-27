import { type Random, randomInt } from '@flemist/simple-utils'
import { TEST_DURATION_MAX } from '../constants'
import type { StressTestArgs } from '../types'
import { generateBoolean } from './primitives'

/** Picks the index of the variant that fails, or gives null when none should */
export function generateErrorVariantIndex(
  rnd: Random,
  options: StressTestArgs,
  variantsCount: number,
): number | null {
  const { errorVariantIndex } = options
  if (variantsCount === 0 || errorVariantIndex === 'none') {
    return null
  }
  if (errorVariantIndex === 'last') {
    return variantsCount - 1
  }
  return errorVariantIndex ?? randomInt(rnd, 0, variantsCount)
}

/**
 * Picks how long each async test of a run takes, in milliseconds of the clock, or 0 for tests without a timer. With more
 * than 1 ms, the clock can jump over the moment when a time limit ends
 */
export function generateTestDuration(
  rnd: Random,
  options: StressTestArgs,
): number {
  return generateBoolean(rnd, options.withDelay)
    ? randomInt(rnd, 1, TEST_DURATION_MAX + 1)
    : 0
}
