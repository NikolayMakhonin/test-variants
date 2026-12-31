import type { IClockTime, Obj } from '@flemist/simple-utils'
import type { ArgsWithSeed, TestEndEvent, TestErrorEvent } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import { FailedTest } from './FailedTest'

/**
 * Does everything that the run has to do for a failed test after its error: writes it into the log, saves the variant, calls
 * onEnd and onError, and lets the user debug the variant. If the run ends with this error, aborts the run, and throws the
 * error as a TestVariantsError, which names the variant. Until the end of this function, the test stays in failedTests of
 * the state, so that no other test starts
 */
export async function handleFailedTest<Args extends Obj>(
  runContext: RunContext<Args>,
  failedTest: FailedTest<Args>,
  /** The indexes of the values of its args, which the iterator has for their variant */
  indexes: readonly number[],
  /** Where the store has the variant, if the test is one of a saved variant */
  savedLocation?: null | string,
): Promise<void> {
  const { abortController, state } = runContext
  const { error, args, tests, isReported, interruptedCall } = failedTest
  const runningTest = state.runningTests.add(tests, args)
  try {
    // The log and the save come first, because the callbacks can end the process or never end, and the user can stop the
    // program in the debugger
    logFailure(runContext, failedTest, savedLocation)
    if (interruptedCall) {
      abortWithErrorLog(interruptedCall.abortController, error, failedTest)
    }
    const effect = isReported
      ? await applyError(runContext, failedTest, indexes, savedLocation)
      : 'none'
    if (!failedTest.failedCallback) {
      await endFailedTest(runContext, failedTest, indexes)
    }
    if (effect === 'runEnd') {
      // Before the test leaves failedTests, so that no other one starts in between
      abortWithErrorLog(abortController, error, failedTest)
      throw failedTest.createError()
    }
  } finally {
    state.runningTests.delete(runningTest)
    state.failedTests.delete(tests)
  }
}

/** Writes the error into the log. For a test of a saved variant, also tells where the store has this variant */
function logFailure<Args extends Obj>(
  { runLogger }: RunContext<Args>,
  failedTest: FailedTest<Args>,
  savedLocation: null | undefined | string,
): void {
  const { error, args, tests, isReported, failedCallback } = failedTest
  failedTest.log(() => {
    if (failedCallback) {
      const { name, event } = failedCallback
      runLogger.logError(`error in ${name}`, event, error)
    } else if (isReported) {
      runLogger.logTestError(args, tests, error)
    }
    if (isReported && savedLocation != null) {
      runLogger.logSavedVariantFailed(savedLocation)
    }
  })
}

/** What an error means for the run. It ends the run, or it is the best one until now, or it changes nothing */
type ErrorEffect = 'runEnd' | 'bestError' | 'none'

/** Like getErrorEffect, but also saves the variant if its error ends the run, or if it is the best one until now */
async function applyError<Args extends Obj>(
  runContext: RunContext<Args>,
  failedTest: FailedTest<Args>,
  indexes: readonly number[],
  savedLocation: null | undefined | string,
): Promise<ErrorEffect> {
  const effect = getErrorEffect(runContext, failedTest, indexes, savedLocation)
  failedTest.log(() => {
    runContext.runLogger.logDebug(
      `error of the test ${failedTest.tests}, its effect on the run: ${effect}`,
    )
  })
  // Without a wait before the save, so that the store gets the variants of parallel tests in the order of their effects. A
  // later one replaces the one before
  if (effect !== 'none' && savedLocation == null) {
    await saveVariant(runContext, failedTest)
  }
  return effect
}

/**
 * Finds out what the error means for the run, and gives it. If it is the best one until now, the iterator gives only
 * variants from now on that can have a better one
 */
function getErrorEffect<Args extends Obj>(
  { options, variantsIterator, state }: RunContext<Args>,
  failedTest: FailedTest<Args>,
  indexes: readonly number[],
  savedLocation: null | undefined | string,
): ErrorEffect {
  const { args, tests } = failedTest
  const { findBestError, replayOptions } = options
  if (
    !findBestError ||
    (savedLocation != null && !replayOptions.useToFindBestError)
  ) {
    // The run ends with the error of the test that has failed first, also if others fail while its callbacks last
    return state.firstFailedTestIndex === tests ? 'runEnd' : 'none'
  }
  try {
    if (!variantsIterator.addError(indexes)) {
      return 'none'
    }
    state.bestFailedTest = failedTest
    return 'bestError'
  } catch (error) {
    // It comes from a template function, from equals, or from limitArgOnError. So the run cannot tell which variants are
    // better, and its search cannot go on
    failedTest.logError('error in findBestError', { args, tests }, error)
    return 'runEnd'
  }
}

/** Saves the args of the test if the run has a store, and tells in the log where they are */
async function saveVariant<Args extends Obj>(
  { runLogger, store }: RunContext<Args>,
  failedTest: FailedTest<Args>,
): Promise<void> {
  if (!store) {
    return
  }
  const { args, tests } = failedTest
  const location = await failedTest.catchLaterError(
    'error in saveErrorVariants',
    { args, tests },
    () => store.save(args),
  )
  if (location != null) {
    failedTest.log(() => {
      runLogger.logVariantSaved(location)
    })
  }
}

/** Waits for the end of an interrupted test, calls the callbacks, and lets the user debug the variant */
async function endFailedTest<Args extends Obj>(
  runContext: RunContext<Args>,
  failedTest: FailedTest<Args>,
  indexes: readonly number[],
): Promise<void> {
  const { onEnd, onError, pauseDebuggerOnError } = runContext.options
  const { error, args, tests, isReported, interruptedCall } = failedTest

  // The test can still use what onEnd closes
  await interruptedCall?.ended
  if (onEnd) {
    const event: TestEndEvent<Args> = { args, tests, error }
    await failedTest.catchLaterError('error in onEnd', event, () =>
      onEnd(event),
    )
  }
  if (!isReported) {
    return
  }
  if (onError) {
    const event: TestErrorEvent<Args> = { error, args, tests }
    await failedTest.catchLaterError('error in onError', event, () =>
      onError(event),
    )
  }
  if (pauseDebuggerOnError ?? true) {
    await failedTest.catchLaterError(
      'error in pauseDebuggerOnError',
      { args, tests },
      () => debugVariant(runContext, args, indexes),
    )
  }
}

/** In milliseconds. A `debugger` statement that takes longer has stopped in a debugger */
const DEBUG_PAUSE_MIN = 50
const DEBUG_REPEATS_MAX = 5

/**
 * Stops at a `debugger` statement if a debugger is attached. As long as the user stays there, repeats the variant until it
 * passes. The repeats should not change the result of the run, because a process that the system stops for a while looks
 * the same as one whose user stays in the debugger. Throws only an error of the log
 */
async function debugVariant<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
  indexes: readonly number[],
): Promise<void> {
  const { options, callTest, abortController, state, runLogger } = runContext
  const { signal } = abortController
  const { time } = options.clockInternal
  /* eslint-disable no-await-in-loop -- The user steps through one repeat after another */
  for (
    let i = 0;
    pauseInDebugger(time) && !signal.aborted && i < DEBUG_REPEATS_MAX;
    i++
  ) {
    runLogger.logDebug(`debug iteration: ${i}`)
    const { tests } = state
    state.tests++
    const result = await callTest(args, tests, true)
    if (!(result instanceof FailedTest)) {
      return
    }
    await handleFailedTest(runContext, result, indexes)
  }
  /* eslint-enable no-await-in-loop */
}

/**
 * Stops at a `debugger` statement if a debugger is attached. Returns whether the user has stayed there, which they do to
 * step through the code
 */
function pauseInDebugger(clockTime: IClockTime): boolean {
  const timeStart = clockTime.value()
  // eslint-disable-next-line no-debugger -- The user debugs a failed test from here
  debugger
  return clockTime.value() - timeStart > DEBUG_PAUSE_MIN
}
