import type { Obj } from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { TestVariantsResult } from '../types'
import type { RunState } from './createRunState'

/** Create test variants run result */
export function createRunResult<Args extends Obj>(
  state: RunState,
  variantsIterator: VariantsIterator<Args>,
  dontThrowIfError: boolean | null | undefined,
): TestVariantsResult<Args> {
  const { bestError } = variantsIterator
  if (bestError && !dontThrowIfError) {
    throw bestError.error
  }

  return {
    iterations: state.iterations,
    bestError,
  }
}
