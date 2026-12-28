import {
  type IPool,
  isPromiseLike,
  type Obj,
  poolWait,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { ArgsWithSeed, TestIterations } from '../types'
import { handleError } from './handleError'
import { handleModeChange } from './handleModeChange'
import type { RunContext } from './RunContext'

function updateIterationState(
  state: RunContext<any>['state'],
  result: TestIterations | null,
): void {
  // There is no result when the abort of the run interrupted the test
  if (result) {
    state.iterationsAsync += result.iterationsAsync
    state.iterations += result.iterationsSync + result.iterationsAsync
  }
}

/** Gets the next variant. An error of a template function or of getSeed is logged with the args that are picked by then */
function nextVariant<Args extends Obj>(
  runContext: RunContext<Args>,
): ArgsWithSeed<Args> | null {
  const { variantsIterator, options } = runContext
  try {
    return variantsIterator.next()
  } catch (error) {
    const { logOptions } = options
    if (logOptions.error) {
      logOptions.func(
        'error',
        `[test-variants] cannot create the next variant, args: ${logOptions.format(variantsIterator.args)}\n${logOptions.format(error)}`,
      )
    }
    throw error
  }
}

function runTest<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
): PromiseOrValue<void> {
  const { testRun, testOptions, state } = runContext
  const tests = state.tests
  state.tests++

  try {
    const promiseOrResult = testRun(args, tests, testOptions)

    if (isPromiseLike(promiseOrResult)) {
      return promiseOrResult.then(
        result => updateIterationState(state, result),
        error => handleError(runContext, args, error, tests),
      )
    }

    updateIterationState(state, promiseOrResult)
  } catch (error) {
    return handleError(runContext, args, error, tests)
  }
}

/**
 * Runs the test in a held slot of the pool, and releases the slot after the test.
 * Never rejects: adds the error that ends the run to errors.
 */
async function runParallelTest<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
  pool: IPool,
  errors: unknown[],
): Promise<void> {
  try {
    const result = runTest(runContext, args)
    if (isPromiseLike(result)) {
      await result
    }
  } catch (error) {
    errors.push(error)
    runContext.abortController.abort(error)
  } finally {
    void pool.release(1)
  }
}

/** Async version of cycle runner */
async function runCycleAsync<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<void> {
  const {
    variantsIterator,
    abortController,
    pool,
    state,
    options,
    yieldToEventLoop,
  } = runContext
  const { parallel, sequentialOnError } = options
  const abortSignal = abortController.signal
  const errors: unknown[] = []
  let slotHeld = false

  try {
    while (!abortSignal.aborted) {
      // Before the choice of the variant, because a limit of the run can be reached during the wait
      const yieldPromise = yieldToEventLoop()
      if (yieldPromise) {
        await yieldPromise
      }

      if (pool) {
        // After a switch of the mode, the slot is still held
        if (!slotHeld) {
          // Wait for pool slot BEFORE fetching args so time advances before limit check
          if (!pool.hold(1)) {
            await poolWait({ pool, count: 1, hold: true })
          }
          slotHeld = true
        }

        // While a variant repeats in the debugger, and after the first error with sequentialOnError,
        // the next variant should wait for the end of all running ones
        if (state.debugVariants > 0 || (sequentialOnError && state.hasError)) {
          await poolWait({ pool, count: parallel - 1, hold: true })
          void pool.release(parallel - 1)
        }
      }

      if (abortSignal.aborted) {
        break
      }

      const args = nextVariant(runContext)
      if (args == null) {
        if (!variantsIterator.nextMode()) {
          break
        }
        const modeChangeResult = handleModeChange(runContext)
        if (isPromiseLike(modeChangeResult)) {
          await modeChangeResult
        }
        continue
      }

      // A template function or getSeed can have aborted the run
      if (abortSignal.aborted) {
        break
      }

      if (pool) {
        void runParallelTest(runContext, args, pool, errors)
        slotHeld = false // ownership transferred to runParallelTest
      } else {
        const result = runTest(runContext, args)
        if (isPromiseLike(result)) {
          await result
        }
      }
    }
  } catch (error) {
    errors.push(error)
    abortController.abort(error)
  }

  // Wait for all parallel tests to complete before returning
  // Acquiring all slots means all tests have released theirs
  if (pool) {
    await poolWait({
      pool,
      count: slotHeld ? parallel - 1 : parallel,
      hold: true,
    })
  }

  if (errors.length > 0) {
    throw errors[0]
  }
}

/**
 * Main iteration loop with sync mode optimization.
 * Runs synchronously when all tests are sync and no async operations are triggered.
 * Iterator handles all termination conditions internally via nextMode() returning false.
 */
export function runIterationLoop<Args extends Obj>(
  runContext: RunContext<Args>,
): PromiseOrValue<void> {
  const { variantsIterator, abortController, pool, yieldToEventLoop } =
    runContext
  const abortSignal = abortController.signal

  // Parallel mode always requires async
  if (pool) {
    return runCycleAsync(runContext)
  }

  while (!abortSignal.aborted) {
    const yieldPromise = yieldToEventLoop()
    if (yieldPromise) {
      return yieldPromise.then(() => runCycleAsync(runContext))
    }

    const args = nextVariant(runContext)
    if (args == null) {
      if (!variantsIterator.nextMode()) {
        break
      }
      const modeChangeResult = handleModeChange(runContext)
      if (isPromiseLike(modeChangeResult)) {
        return modeChangeResult.then(() => runCycleAsync(runContext))
      }
      continue
    }

    if (abortSignal.aborted) {
      break
    }

    const result = runTest(runContext, args)
    if (isPromiseLike(result)) {
      return result.then(() => runCycleAsync(runContext))
    }
  }
}
