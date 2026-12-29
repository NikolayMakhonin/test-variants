export * from '../common'

import type { Obj } from '@flemist/simple-utils'
import { createTestVariantsWithStore } from '../common/test-variants/createTestVariants'
import type {
  TestVariantsSetArgs,
  TestVariantsTest,
} from '../common/test-variants/types'
import { createSaveErrorVariantsStore } from './test-variants/createSaveErrorVariantsStore'

/**
 * Creates a function that calls the test for each combination of the values of its args, as nested loops over these values
 * would. First it takes the values, and the function that it then returns takes the options and runs the tests. The option
 * saveErrorVariants works only in this version for Node.js, because it needs files
 */
export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
): TestVariantsSetArgs<Args> {
  return createTestVariantsWithStore<Args>(test, createSaveErrorVariantsStore)
}
