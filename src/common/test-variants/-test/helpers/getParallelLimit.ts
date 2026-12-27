import type { TestVariantsRunOptions } from '../../types'

/** Gives how many tests can run at the same time by the option parallel of a run. Infinity means any number */
export function getParallelLimit(
  parallel: TestVariantsRunOptions['parallel'],
): number {
  const count = typeof parallel === 'object' ? parallel?.count : parallel
  if (count === true) {
    return Infinity
  }
  return count ? Math.max(1, count) : 1
}
