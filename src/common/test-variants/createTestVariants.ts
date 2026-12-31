import type { Obj } from '@flemist/simple-utils'
import type { TestVariantsTemplates } from './iterator/types'
import { createRunContext } from './run/createRunContext'
import { runTestVariants } from './run/runTestVariants'
import type {
  CreateTestVariantsOptions,
  TestVariantsRun,
  TestVariantsTest,
} from './types'

/**
 * Creates a function that calls the test for each combination of the values of its args, as nested loops over these values
 * would. The function takes the values and the options of the run
 */
export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
  options?: null | CreateTestVariantsOptions<Args>,
): TestVariantsRun<Args> {
  return async function testVariants(templates, ...[runOptions]) {
    const runContext = createRunContext(
      test,
      // The templates can have more args than the test function declares
      templates as TestVariantsTemplates<Args>,
      runOptions ?? {},
      options?.createSaveErrorVariantsStore,
    )
    return runTestVariants(runContext)
  }
}
