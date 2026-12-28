import { type Random, randomInt } from '@flemist/simple-utils'
import type { StressTestArgs } from '../types'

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
