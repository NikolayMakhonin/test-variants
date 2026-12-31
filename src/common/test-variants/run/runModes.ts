import {
  isPromiseLike,
  type Obj,
  poolWait,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { ArgsWithSeed, TestIterations } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import type { RunState } from './createRunState'
import { handleModeChange } from './handleModeChange'
import { handleTestError } from './handleTestError'

/**
 * Lets the modes take turns until the run is over. Runs their tests one after another, or several at the same time, and
 * waits for the last ones. Throws the error that has ended the run
 */
export async function runModes<Args extends Obj>(
  runContext: RunContext<Args>,
): Promise<void> {
  const { options, abortController, pool, runLogger } = runContext
  const errors: unknown[] = []

  function endRun(error: unknown): void {
    errors.push(error)
    abortWithErrorLog(abortController, error, runLogger)
  }

  await runSteps(runContext, endRun).catch(endRun)
  // After this wait, all slots are free, so all tests have ended
  await poolWait({ pool, count: options.parallel })

  if (errors.length > 0) {
    // An error of onModeChange aborts the run at once. If the error of a test still comes after it, the test has failed
    // before, and only its callbacks have lasted longer. So the last error is the one that has ended the run
    throw errors.pop()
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
 * How many slots of the pool have to be free before the next test starts. While the callbacks of a failed test last, or the
 * user debugs its variant, all of them have to be. The error of this test then ends the run, or leaves fewer variants, so a
 * test that starts before can be useless. With sequentialOnError, all have to be free also after the first error
 */
function getNeededSlots<Args extends Obj>({
  options,
  state,
}: RunContext<Args>): number {
  const isAlone =
    state.failedTests.size > 0 ||
    (options.sequentialOnError && state.firstFailedTestIndex != null)
  return isAlone ? options.parallel : 1
}

/**
 * Gets the args of the next test, or null when the turn of the mode is over. An error of a template function or of getSeed
 * is logged with the args that are picked by then
 */
function getNextVariant<Args extends Obj>(
  runContext: RunContext<Args>,
): ArgsWithSeed<Args> | null {
  const { variantsIterator, runLogger } = runContext
  try {
    return variantsIterator.next()
  } catch (error) {
    runLogger.logError(
      'cannot create the next variant, args',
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
  const { tests } = state
  state.tests++

  try {
    const promiseOrResult = callTest(args, tests)
    if (isPromiseLike(promiseOrResult)) {
      // If the test fails, the search for the best error needs the indexes of its variant. The iterator has them until it
      // gives the next variant, which only a parallel run takes before the end of this test. Every other run needs no copy
      // for a test that passes
      const indexes =
        options.parallel > 1 ? [...variantsIterator.indexes] : null
      const runningTest = state.runningTests.add(tests, args)
      return promiseOrResult.then(
        result => {
          state.runningTests.delete(runningTest)
          countIterations(state, result)
        },
        (error: unknown) => {
          state.runningTests.delete(runningTest)
          return handleTestError(
            runContext,
            args,
            indexes ?? [...variantsIterator.indexes],
            error,
            tests,
          )
        },
      )
    }
    countIterations(state, promiseOrResult)
    return undefined
  } catch (error) {
    const indexes = [...variantsIterator.indexes]
    return handleTestError(runContext, args, indexes, error, tests)
  }
}

function countIterations(state: RunState, result: TestIterations | null): void {
  // There is no result when the abort of the run interrupted the test
  if (result) {
    state.iterationsAsync += result.iterationsAsync
    state.iterations += result.iterationsSync + result.iterationsAsync
  }
}
