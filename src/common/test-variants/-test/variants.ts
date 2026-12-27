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

import { createTestVariants } from '#this'
import { Random } from '@flemist/simple-utils'
import type { ErrorEvent, ModeChangeEvent, TestVariantsLogType } from '../types'
import { isLogEnabled, runWithLogs } from './log'
import type { LogOptions, StressTestArgs, TestArgs } from './types'
import { deepFreezeJsonLike } from './helpers/deepFreezeJsonLike'
import { getVariants } from './helpers/getVariants'
import { generateBoundaryInt } from './generators/primitives'
import { generateTemplate } from './generators/template'
import { generateLogOptions, generateRunOptions } from './generators/run'
import {
  generateErrorVariantIndex,
  generateTestDuration,
} from './generators/testFunc'
import { LogInvariant } from './invariants/LogInvariant'
import { ErrorInvariant } from './invariants/ErrorInvariant'
import { ParallelInvariant } from './invariants/ParallelInvariant'
import { CallOptionsInvariant } from './invariants/CallOptionsInvariant'
import { CallController } from './helpers/CallController'
import { TestError } from './helpers/TestError'
import { getParallelLimit } from './helpers/getParallelLimit'
import { runWithClock } from './helpers/runWithClock'
import { log } from './helpers/log'
import { RunModel } from './RunModel'

// When a run fails, the test repeats it with this log. The model logs each step then, so progress messages add nothing
const LOG_ALL: LogOptions = {
  replay: true,
  start: true,
  progress: false,
  completed: true,
  error: true,
  modeChange: true,
  debug: true,
}

async function executeStressTest(options: StressTestArgs): Promise<void> {
  // region generate test parameters
  const rnd = new Random(options.seed)

  const template = generateTemplate(rnd, options)
  const variants = getVariants(template)
  const errorVariantIndex = generateErrorVariantIndex(
    rnd,
    options,
    variants.length,
  )
  const retriesToError = generateBoundaryInt(rnd, options.retriesToErrorMax)
  const testDuration = generateTestDuration(rnd, options)

  const runOptions = generateRunOptions(rnd, options, template, variants.length)
  const logOptionsRandom = generateLogOptions(rnd, options)
  const logOptions = isLogEnabled() ? LOG_ALL : logOptionsRandom

  // endregion

  if (isLogEnabled()) {
    log('<template>')
    log(template)
    log('</template>')
    log('<runOptions>')
    log(runOptions)
    log('</runOptions>')
    log('<expected>')
    log('retriesToError: ', retriesToError)
    log('errorVariantIndex: ', errorVariantIndex)
    log('variants: ', variants)
    log('</expected>')
  }

  const callController = new CallController(options.async, testDuration)

  // Initialize invariants
  const runModel = new RunModel({
    variants,
    runOptions,
    withDelay: testDuration > 0,
    clock: callController.clock,
  })
  const errorInvariant = new ErrorInvariant(runOptions)
  const parallelInvariant = new ParallelInvariant(
    options,
    runOptions,
    callController,
  )
  const parallelLimit = getParallelLimit(runOptions.parallel)
  const logInvariant = new LogInvariant(logOptions, parallelLimit)
  const callOptionsInvariant = new CallOptionsInvariant(
    callController.clock,
    callController,
  )

  let checkError: unknown

  /**
   * Runs checks inside of the run, which can lose their error: with findBestError it goes on after an error, and a
   * parallel run throws only its first one. So the first error of a check is kept here, and it aborts the run
   */
  function check(func: () => void): void {
    try {
      func()
    } catch (err) {
      checkError ??= err
      callController.abort(err)
      throw err
    }
  }

  function logFunc(type: TestVariantsLogType, message: string): void {
    if (isLogEnabled()) {
      log(`[${type}] ${message}`)
    }
    check(() => {
      logInvariant.onLog(type, message, callController.callCount)
    })
  }

  function onError(event: ErrorEvent<TestArgs>): void {
    check(() => {
      errorInvariant.onError(event)
    })
  }

  function onModeChange(event: ModeChangeEvent): void {
    check(() => {
      logInvariant.onModeChange(event.modeIndex, event.mode.mode)
      runModel.onModeChange(event)
    })
  }

  // Create test function
  let errorVariantTests = 0
  const testFunc = createTestVariants(function innerTest(
    args: TestArgs,
    callOptions,
  ) {
    const tests = callController.callCount
    let variantIndex!: number
    return callController.call(
      () => {
        check(() => {
          callOptionsInvariant.onCall(callOptions)
          deepFreezeJsonLike(args)
          variantIndex = runModel.onTest(args)
          parallelInvariant.onTest()
        })
      },
      () => {
        if (variantIndex !== errorVariantIndex) {
          return
        }
        // The variant passes retriesToError times before each of its errors
        errorVariantTests++
        if (errorVariantTests % (retriesToError + 1) !== 0) {
          return
        }
        const error = new TestError(`the test ${tests} fails`)
        errorInvariant.onThrow({ error, args, tests })
        runModel.onError(variantIndex)
        parallelInvariant.onError()
        throw error
      },
    )
  })

  const { result, caughtError } = await runWithClock(callController.clock, () =>
    testFunc(template)({
      ...runOptions,
      log: { ...logOptions, func: logFunc },
      onError,
      onModeChange,
      abortSignal: callController.abortSignal,
      clock: callController.clock,
      clockInternal: callController.clock,
    }),
  )

  if (isLogEnabled()) {
    if (result != null) {
      log('<result>')
      log(result)
      log('</result>')
    } else {
      log('<noResult/>')
    }
    if (caughtError) {
      log('<caughtError>')
      log(caughtError)
      log('</caughtError>')
    } else {
      log('<noThrownError/>')
    }
  }

  if (checkError != null) {
    throw checkError
  }
  // The test throws nothing but TestError, so any other error comes from a defect of the library
  if (caughtError != null && !(caughtError instanceof TestError)) {
    throw caughtError
  }

  // Validate using invariants
  runModel.validateFinal()
  errorInvariant.validateFinal(result, caughtError)
  if (result != null && result.iterations !== callController.iterations) {
    throw new Error(
      `[test] the run returns ${result.iterations} iterations; expected: ${callController.iterations}`,
    )
  }
  // With findBestError: completed is logged before throwing
  // Without findBestError: error is thrown immediately without completed
  const completedSkipped = caughtError != null && !runOptions.findBestError
  logInvariant.validateFinal(errorInvariant.reportedCount, completedSkipped)
  parallelInvariant.validateFinal()
  callOptionsInvariant.validateFinal()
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
        // ignore because real error is in err variable
      }
      throw err
    }
  },
)
