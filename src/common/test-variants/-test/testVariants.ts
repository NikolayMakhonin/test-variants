/**
 * # Debugging and Coding Work Instructions
 *
 * These are my (project owner) mandatory instructions for LLM agents working with this file.
 * Follow these instructions with absolute priority according to project rules.
 *
 * ## Before Starting Work
 *
 * Read and apply all documentation required for TypeScript test files with ultra-performance code:
 * - @/ai/project/base/docs/rules/docs/documentation.md
 * - @/ai/project/base/docs/rules/common/code.md
 * - @/ai/project/base/docs/rules/common/naming.md
 * - @/ai/project/base/docs/rules/common/logging.md
 * - @/ai/project/base/docs/rules/code/TypeScript/rules/lib.md
 * - @/ai/project/base/docs/rules/common/design-principles.md
 * - @/ai/project/base/docs/rules/code/test-development/principles.md
 *
 * After completing modifications, execute code review:
 * - @/ai/project/base/docs/rules/common/error-analysis.md
 *
 * ## Stress Test Philosophy
 *
 * The goal of stress tests is to FIND errors, not to pass tests.
 * Tests must fail on any unexpected behavior - this is their primary purpose.
 * Polish code to perfection through massive verification of everything.
 *
 * Strive to find as many explicit and implicit errors and unexpected behaviors as possible.
 * Never sweep bugs under the rug.
 * Never fix bugs with workarounds; always search for systemic root causes.
 * Debugging time is irrelevant; actual debugging and code improvement is what matters.
 *
 * ## Coverage Requirements
 *
 * Test all possible variations of all parameters, modes, edge cases, and combinations.
 * Perform all possible verifications of all results, states, and invariants.
 * Include boundary conditions, zero values, empty inputs, and impossible cases.
 *
 * ## Code Quality Requirements
 *
 * - Maximize performance for millions of iterations using ultra-performance patterns
 * - Maximize cleanliness, simplicity, and code quality
 * - Search for most simple, most effective, most competent, most flexible, and most reliable solutions
 * - Apply discovered solutions systematically to all similar cases
 * - Improve code, tests, and logs during every modification
 * - Eliminate workarounds and bad code; bring everything to ideal order
 *
 * ## Logging Requirements
 *
 * - Format logs with XML tags for LLM parsing
 * - Write logs exclusively for LLM debugging
 * - Enable logs exclusively when error is caught and exclusively for duration of one repeated execution
 * - Ensure logs provide all information necessary for debugging
 *
 * ## Language Requirements
 *
 * Write all code, comments, and logs in English following all project text writing rules
 */

// eslint-disable-next-line sonarjs/no-implicit-dependencies -- By the imports of package.json, #this is the entry of this library for Node.js or for browsers, not a package
import { createTestVariants } from '#this'
import { delay, type PromiseOrValue } from '@flemist/simple-utils'
import type {
  SaveErrorVariantsStore,
  TestIterations,
  TestVariantsTestOptions,
} from '../types'
import type { AbortMoment } from './generators/generateAbortMoment'
import { generateTestCase } from './generators/generateTestCase'
import { CallController } from './helpers/CallController'
import { changeSavedArgs } from './helpers/changeSavedArgs'
import { ClockWithStays } from './helpers/ClockWithStays'
import { ErrorController } from './helpers/ErrorController'
import { isLogEnabled, logProperties, runWithLogs } from './helpers/log'
import { runWithClock } from './helpers/runWithClock'
import { runWithMathRandom } from './helpers/runWithMathRandom'
import { RunChecker } from './RunChecker'
import type { StressTestArgs, TestArgs } from './types'

async function executeStressTest(options: StressTestArgs): Promise<void> {
  const testCase = generateTestCase(options)
  const {
    template,
    savedVariants,
    saveDuration,
    savedArgsChange,
    abortMoment,
    isDebugged,
    runOptions,
    rndOfRun,
  } = testCase
  if (isLogEnabled()) {
    logProperties(testCase)
  }

  const callController = new CallController(testCase)
  const { clock } = callController
  const errorController = new ErrorController(testCase)
  const runChecker = new RunChecker(testCase, callController, errorController)

  /** Aborts the run from outside, if the test case has this moment for it */
  function abortAtMoment(testIndex: number, place: AbortMoment['place']): void {
    if (abortMoment?.testIndex === testIndex && abortMoment.place === place) {
      const reason = new Error('the run is aborted from outside')
      runChecker.onAbort(reason)
      callController.abort(reason)
    }
  }

  function innerTest(
    args: TestArgs,
    testOptions: TestVariantsTestOptions,
  ): PromiseOrValue<TestIterations> {
    let testIndex!: number

    return callController.call({
      abortSignal: testOptions.abortSignal,
      start: isAsync => {
        testIndex = runChecker.onTestStart(args, testOptions, isAsync)
        abortAtMoment(testIndex, 'start')
      },
      end: result => {
        // Without this test, the run can have come to its end already. An abort then changes nothing, but nothing shows it
        if (!runChecker.isTestGivenUp(testIndex)) {
          abortAtMoment(testIndex, 'end')
        }
        const error = errorController.createError('test', testIndex)
        if (runChecker.isTestInterrupted(testIndex)) {
          runChecker.onInterruptedTestEnd(testIndex, error)
        } else {
          runChecker.onTestEnd(
            { args, testIndex, ...(error ? { error } : { result }) },
            result.iterationsAsync > 0,
          )
        }
        if (error) {
          throw error
        }
        return result
      },
      abort: reason => {
        runChecker.onTestAbort({ args, testIndex, error: reason })
      },
    })
  }

  function createStore(): SaveErrorVariantsStore<TestArgs> {
    let savesCount = 0
    return {
      load: () => Promise.resolve(savedVariants),
      save: async args => {
        const location = `the place of the save ${savesCount}`
        savesCount++
        const testIndex = runChecker.onSaveStart(args)
        await delay(saveDuration, null, clock)
        abortAtMoment(testIndex, 'save')
        const error = errorController.createError('save', testIndex)
        const savedVariant = {
          args: changeSavedArgs(args, savedArgsChange),
          location,
        }
        runChecker.onSaveEnd({ args, testIndex }, savedVariant, error)
        if (error) {
          throw error
        }
        return savedVariant
      },
    }
  }

  const testFunc = createTestVariants<TestArgs>(innerTest, {
    createSaveErrorVariantsStore: createStore,
  })

  const { result, caughtError } = await runWithMathRandom(rndOfRun, () =>
    runWithClock(clock, () => {
      const clockInternal = new ClockWithStays(clock)
      const promise = testFunc(template, {
        ...runOptions,
        ...runChecker.getRunOptions(abortAtMoment),
        abortSignal: callController.abortSignal,
        clock,
        clockInternal,
      })
      // The run has taken its times from the clock now. It does not come to a `debugger` statement inside of this call
      clockInternal.hasStays = isDebugged
      return promise
    }),
  )
  if (isLogEnabled()) {
    logProperties({ result, caughtError })
  }
  runChecker.onRunEnd(result, caughtError)
}

export const testVariants = createTestVariants(
  async (options: StressTestArgs) => {
    try {
      await executeStressTest(options)
    } catch (err) {
      try {
        await runWithLogs(async () => {
          await executeStressTest(options)
        })
      } catch {
        // The repeat fails in the same way, and the first error is thrown below
      }
      throw err
    }
  },
)
