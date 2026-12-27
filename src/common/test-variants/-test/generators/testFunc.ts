import { type Random, randomInt } from '@flemist/simple-utils'
import { TEST_DURATION_MAX } from '../constants'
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
