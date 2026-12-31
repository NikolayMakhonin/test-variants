export * from '../common'

import type { Obj } from '@flemist/simple-utils'
import { createTestVariants as createTestVariantsCommon } from '../common/test-variants/createTestVariants'
import type {
  CreateTestVariantsOptions,
  TestVariantsRun,
  TestVariantsTest,
} from '../common/test-variants/types'
import { createSaveErrorVariantsStore } from './test-variants/createSaveErrorVariantsStore'

/**
 * Creates a function that calls the test for each combination of the values of its args, as nested loops over these values
 * would. The function takes the values and the options of the run. In this version for Node.js, a run with the option
 * saveErrorVariants keeps its variants in files, unless you pass createSaveErrorVariantsStore
 */
export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
  options?: null | CreateTestVariantsOptions<Args>,
): TestVariantsRun<Args> {
  return createTestVariantsCommon(test, {
    ...options,
    createSaveErrorVariantsStore:
      options?.createSaveErrorVariantsStore ?? createSaveErrorVariantsStore,
  })
}
