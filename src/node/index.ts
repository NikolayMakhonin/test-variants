export * from '../common'

import type { Obj } from '@flemist/simple-utils'
import { createTestVariants as createTestVariantsCommon } from '../common/test-variants/createTestVariants'
import type {
  TestVariantsCall,
  TestVariantsSetArgs,
  TestVariantsTemplatesExt,
} from '../common/test-variants/types'
import type { TestVariantsTest } from '../common/test-variants/run/types'
import { createSaveErrorVariantsStore } from './test-variants/createSaveErrorVariantsStore'

export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
): TestVariantsSetArgs<Args> {
  const setArgs = createTestVariantsCommon(test)
  return function testVariantsArgs<ArgsExtra extends Obj>(
    args: TestVariantsTemplatesExt<Omit<Args, 'seed'>, ArgsExtra>,
  ): TestVariantsCall<Args> {
    const call = setArgs(args)
    return function testVariantsCall(options) {
      return call({
        ...options,
        createSaveErrorVariantsStore,
      })
    }
  }
}
