import {
  isPromiseLike,
  type Obj,
  poolWait,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { ArgsWithSeed, TestIterations } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import { FailedTest } from './FailedTest'
import { getErrorLogger } from './getErrorLogger'
import { handleFailedTest } from './handleFailedTest'
import { handleModeChange } from './handleModeChange'

/**
 * Lets the modes take turns until the run is over. Runs their tests one after another, or several at the same time, and
 * waits for the last ones. Throws the error that has ended the run
 */
export async function runModes<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<void> {
  const { options, abortController, pool } = runContext
  const errors: unknown[] = []

  function endRun(error: unknown): void {
    errors.push(error)
    abortWithErrorLog(abortController, error, getErrorLogger(runContext))
  }

  await runSteps(runContext, endRun).catch(endRun)
  // After this wait, all slots are free, so all tests have ended
  await poolWait({ pool, count: options.parallel })

  if (errors.length > 0) {
    // The first error aborts the run. If the error of a test still comes after it, the test has failed before, and only its
    // callbacks have lasted longer. The state holds this test, and by it, getRunError gives both errors together
    throw errors[0]
  }
}

/**
 * Starts the tests, and begins the turns of the modes, until the run is over. Parallel tests can still run then. If one of
 * them ends the run, endRun gets its error
 */
async function runSteps<Args extends Obj>(
  runContext: RunContext<Args>,
  endRun: (error: unknown) => void,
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
      ? startTest(runContext, args, endRun)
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
 * How many slots of the pool have to be free before the next test starts. As long as the run has work to do for a failed
 * test, such as the save of its variant or a callback, all of them have to be. The error of this test then ends the run, or
 * leaves fewer variants, so a test that starts before can be useless. With sequentialOnError, all have to be free also
 * after the first error
 */
function getNeededSlots<Args extends Obj>({
  options,
  state,
}: RunContext<Args>): number {
  const isAlone =
    state.failedTests.size > 0 ||
    (options.sequentialOnError && state.bestFailedTest != null)
  return isAlone ? options.parallel : 1
}

/**
 * Gets the args of the next test, or null when the turn of the mode is over. An error of a template function or of getSeed
 * is logged with the args that are picked by then
 */
function getNextVariant<Args extends Obj>(
  runContext: RunContext<Args>,
): ArgsWithSeed<Args> | null {
  const { variantsIterator } = runContext
  try {
    return variantsIterator.next()
  } catch (error) {
    getErrorLogger(runContext).logError(
      'error at the next variant',
      variantsIterator.args,
      error,
    )
    throw error
  }
}

/**
 * Starts a test. Gives a promise only if the next test has to wait for the end of this one. In a parallel run, the test
 * holds a slot of the pool until its end instead, and if its error ends the run, endRun gets this error
 */
function startTest<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
  endRun: (error: unknown) => void,
): PromiseOrValue<void> {
  const { options, pool } = runContext
  const promiseOrVoid = testVariant(runContext, args)
  if (!isPromiseLike(promiseOrVoid) || options.parallel <= 1) {
    return promiseOrVoid
  }
  pool.hold(1)
  void promiseOrVoid.catch(endRun).then(() => pool.release(1))
  return undefined
}

/**
 * Runs the test with these args, which the iterator has given as its last variant, and counts it. Throws only an error
 * that ends the run
 */
function testVariant<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
): PromiseOrValue<void> {
  const { options, variantsIterator, callTest, state } = runContext
  const testIndex = state.tests
  state.tests++

  const promiseOrResult = callTest(args, testIndex)
  if (!isPromiseLike(promiseOrResult)) {
    return endTest(runContext, promiseOrResult)
  }
  // If the test fails, the search for the best error needs the indexes of its variant. The iterator has them until it gives
  // the next variant, which only a parallel run takes before the end of this test. Every other run needs no copy for a test
  // that passes
  const indexes = options.parallel > 1 ? [...variantsIterator.indexes] : null
  const runningTest = state.runningTests.add(testIndex, args)
  return promiseOrResult.then(result => {
    state.runningTests.delete(runningTest)
    return endTest(runContext, result, indexes)
  })
}

/**
 * Counts the iterations of a test that has passed, or handles its failure. Without the indexes of its variant, takes those
 * that the iterator has
 */
function endTest<Args extends Obj>(
  runContext: RunContext<Args>,
  result: TestIterations | FailedTest<Args>,
  indexes?: null | readonly number[],
): PromiseOrValue<void> {
  const { variantsIterator, state } = runContext
  if (result instanceof FailedTest) {
    return handleFailedTest(
      runContext,
      result,
      indexes ?? [...variantsIterator.indexes],
    )
  }
  state.iterationsAsync += result.iterationsAsync
  state.iterations += result.iterationsSync + result.iterationsAsync
  return undefined
}
