export * from '../common'

import type { Obj } from '@flemist/simple-utils'
import { createTestVariantsWithStore } from '../common/test-variants/createTestVariants'
import type {
  TestVariantsSetArgs,
  TestVariantsTest,
} from '../common/test-variants/types'
import { createSaveErrorVariantsStore } from './test-variants/createSaveErrorVariantsStore'

export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
): TestVariantsSetArgs<Args> {
  return createTestVariantsWithStore<Args>(test, createSaveErrorVariantsStore)
}
