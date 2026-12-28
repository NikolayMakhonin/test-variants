import {
  isPromiseLike,
  type Obj,
  poolWait,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { ArgsWithSeed, TestIterations } from '../types'
import type { RunState } from './createRunState'
import { handleError } from './handleError'
import { handleModeChange } from './handleModeChange'
import type { RunContext } from './RunContext'

/**
 * Runs one test after another, or several at the same time, until the run is over, and waits for the last ones. Throws the
 * first error that ends the run
 */
export async function runIterationLoop<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<void> {
  const { options, abortController, pool } = runContext
  const errors: unknown[] = []

  function onError(error: unknown): void {
    errors.push(error)
    abortController.abort(error)
  }

  await runSteps(runContext, onError).catch(onError)
  // After this wait, all slots are free, so all tests have ended
  await poolWait({ pool, count: options.parallel })

  if (errors.length > 0) {
    throw errors[0]
  }
}

/**
 * Starts the tests, and begins the turns of the modes, until the run is over. Parallel tests can still run then. If one of
 * them ends the run, onError gets its error
 */
async function runSteps<Args extends Obj>(
  runContext: RunContext<Args>,
  onError: (error: unknown) => void,
): Promise<void> {
  const { variantsIterator, abortController, pool, yieldToEventLoop } =
    runContext
  const { signal } = abortController

  /* eslint-disable no-await-in-loop -- Each step and each wait begins only after the end of the one before it */
  while (!signal.aborted) {
    const args = getNextVariant(runContext)
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- A template function or getSeed can have aborted the run
    if (signal.aborted || (!args && !variantsIterator.nextMode())) {
      return
    }
    const promiseOrVoid = args
      ? startTest(runContext, args, onError)
      : handleModeChange(runContext)
    // Without this check, with an await also after each sync test, a run of empty tests took 20 to 27% more time
    if (isPromiseLike(promiseOrVoid)) {
      await promiseOrVoid
    }

    // Both waits come before the next variant is picked, because meanwhile the run can reach a limit, and an error of a
    // running test can leave fewer variants
    const yieldPromise = yieldToEventLoop()
    if (yieldPromise) {
      await yieldPromise
    }
    while (!pool.canHold(getNeededSlots(runContext))) {
      await pool.tick()
    }
  }
  /* eslint-enable no-await-in-loop */
}

/**
 * How many slots of the pool have to be free before the next test starts. After the first error with sequentialOnError,
 * and while a variant repeats in the debugger, the next test waits for the end of all running ones
 */
function getNeededSlots<Args extends Obj>({
  options,
  state,
}: RunContext<Args>): number {
  const isAlone =
    state.debugVariants > 0 || (options.sequentialOnError && state.hasError)
  return isAlone ? options.parallel : 1
}

/**
 * Gets the args of the next test, or null when the turn of the mode is over. An error of a template function or of getSeed
 * is logged with the args that are picked by then
 */
function getNextVariant<Args extends Obj>(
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

/**
 * Starts a test. Gives a promise only if the next test has to wait for the end of this one. In a parallel run, the test
 * holds a slot of the pool until its end instead, and if its error ends the run, onError gets this error
 */
function startTest<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
  onError: (error: unknown) => void,
): PromiseOrValue<void> {
  const { options, pool } = runContext
  const promiseOrVoid = runTest(runContext, args)
  if (!isPromiseLike(promiseOrVoid) || options.parallel <= 1) {
    return promiseOrVoid
  }
  pool.hold(1)
  void promiseOrVoid.catch(onError).then(() => pool.release(1))
  return undefined
}

/** Runs the test with these args, and counts it. Throws only an error that ends the run */
function runTest<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
): PromiseOrValue<void> {
  const { testRun, testOptions, state } = runContext
  const { tests } = state
  state.tests++

  try {
    const promiseOrResult = testRun(args, tests, testOptions)
    if (isPromiseLike(promiseOrResult)) {
      return promiseOrResult.then(
        result => countIterations(state, result),
        (error: unknown) => handleError(runContext, args, error, tests),
      )
    }
    countIterations(state, promiseOrResult)
    return undefined
  } catch (error) {
    return handleError(runContext, args, error, tests)
  }
}

function countIterations(state: RunState, result: TestIterations | null): void {
  // There is no result when the abort of the run interrupted the test
  if (result) {
    state.iterationsAsync += result.iterationsAsync
    state.iterations += result.iterationsSync + result.iterationsAsync
  }
}
