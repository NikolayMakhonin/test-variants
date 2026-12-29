import type { Obj } from '@flemist/simple-utils'
import type { TestVariantsTemplates } from './iterator/types'
import { createRunContext } from './run/createRunContext'
import { runTestVariants } from './run/runTestVariants'
import type { CreateSaveErrorVariantsStore } from './run/types'
import type { TestVariantsSetArgs, TestVariantsTest } from './types'

/**
 * Creates a function that calls the test for each combination of the values of its args, as nested loops over these values
 * would. First it takes the values, and the function that it then returns takes the options and runs the tests
 */
export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
): TestVariantsSetArgs<Args> {
  return createTestVariantsWithStore(test, null)
}

/**
 * Like createTestVariants, but with a store for the option saveErrorVariants. Without createSaveErrorVariantsStore, this
 * option does nothing
 */
export function createTestVariantsWithStore<Args extends Obj>(
  test: TestVariantsTest<Args>,
  createSaveErrorVariantsStore: CreateSaveErrorVariantsStore<Args> | null,
): TestVariantsSetArgs<Args> {
  return function testVariantsSetArgs(args) {
    return async function testVariantsCall(options) {
      const runContext = createRunContext(
        test,
        // The templates can have more args than the test function declares
        args as TestVariantsTemplates<Args>,
        options ?? {},
        createSaveErrorVariantsStore,
      )
      return runTestVariants(runContext)
    }
  }
}
