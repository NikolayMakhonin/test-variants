import type { IClockTime, Obj } from '@flemist/simple-utils'
import { getArgNamesNotFoundAgain } from '../iterator/helpers/savedVariant'
import type { TemplateVariant } from '../iterator/types'
import type {
  ArgsWithSeed,
  SavedVariant,
  TestEndEvent,
  TestErrorEvent,
} from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import { FailedTest } from './FailedTest'

/**
 * Does everything that the run has to do for a failed test after its error: writes it into the log, saves the variant, calls
 * onEnd and onError, and lets the user debug the variant. If the run ends with this error, aborts the run, and throws the
 * error. Until the end of this function, the test stays in failedTests of the state, so that no other test starts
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
  const { error, args, testIndex, isReported, interruptedCall } = failedTest
  const runningTest = state.runningTests.add(testIndex, args)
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
      throw error
    }
  } finally {
    state.runningTests.delete(runningTest)
    state.failedTests.delete(testIndex)
  }
}

/** Writes the error into the log. For a test of a saved variant, also tells where the store has this variant */
function logFailure<Args extends Obj>(
  { runLogger }: RunContext<Args>,
  failedTest: FailedTest<Args>,
  savedLocation: null | undefined | string,
): void {
  const { error, args, testIndex, isReported, failedCallback } = failedTest
  failedTest.log(() => {
    if (failedCallback) {
      const { name, event } = failedCallback
      runLogger.logError(`error in ${name}`, event, error)
    } else if (isReported) {
      runLogger.logTestError(args, testIndex, error)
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
  const effect = getErrorEffect(runContext, failedTest, indexes)
  failedTest.log(() => {
    runContext.runLogger.logDebug(
      `error of the test ${failedTest.testIndex}, its effect on the run: ${effect}`,
    )
  })
  // Without a wait before the save, so that the store gets the variants of parallel tests in the order of their effects. If
  // they share a file, by getFilePath, it then ends up with that of the best error
  if (effect !== 'none' && savedLocation == null) {
    await saveVariant(runContext, failedTest, indexes)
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
): ErrorEffect {
  const { args, testIndex } = failedTest
  if (!options.findBestError) {
    // The run ends with the error of the test that has failed first, also if others fail while its callbacks last
    return state.bestFailedTest === failedTest ? 'runEnd' : 'none'
  }
  try {
    if (!variantsIterator.addError({ args, indexes })) {
      return 'none'
    }
    state.bestFailedTest = failedTest
    return 'bestError'
  } catch (error) {
    // It comes from a template function, from equals, or from limitArgOnError. So the run cannot tell which variants are
    // better, its search cannot go on, and this test counts as the best one
    failedTest.logError('error in findBestError', { args, testIndex }, error)
    state.bestFailedTest = failedTest
    return 'runEnd'
  }
}

/**
 * Saves the args of the test if the run has a store, and tells in the log where they are. If later runs cannot repeat the
 * test by what the store has kept, this counts as an error of the save
 */
async function saveVariant<Args extends Obj>(
  runContext: RunContext<Args>,
  failedTest: FailedTest<Args>,
  indexes: readonly number[],
): Promise<void> {
  const { runLogger, store } = runContext
  if (!store) {
    return
  }
  const { args, testIndex } = failedTest
  await failedTest.catchLaterError(
    'error in saveErrorVariants',
    { args, testIndex },
    async () => {
      const savedVariant = await store.save(args)
      failedTest.log(() => {
        runLogger.logVariantSaved(savedVariant.location)
      })
      checkSavedVariant(runContext, { args, indexes }, savedVariant)
    },
  )
}

/**
 * Throws if a later run with the same templates and options would not test the failed variant again by what the store gives
 * back for it. The error names the args whose values such a run would not find
 */
function checkSavedVariant<Args extends Obj>(
  { options, variantsIterator }: RunContext<Args>,
  failedVariant: TemplateVariant<Args>,
  savedVariant: SavedVariant<Args>,
): void {
  const { equals, replayOptions } = options
  const { extendTemplates } = replayOptions
  const argNames = getArgNamesNotFoundAgain(
    variantsIterator.templates,
    failedVariant,
    savedVariant.args,
    { equals, extendTemplates },
  )
  if (argNames.length > 0) {
    throw new Error(
      `[saveErrorVariants] the variant is saved in ${savedVariant.location}, but later runs cannot repeat its test, because they will not find the values of these args again: ${argNames.join(', ')}. What can help: argsToJson with jsonToArgs, equals, or extendTemplates`,
    )
  }
}

/** Waits for the end of an interrupted test, calls the callbacks, and lets the user debug the variant */
async function endFailedTest<Args extends Obj>(
  runContext: RunContext<Args>,
  failedTest: FailedTest<Args>,
  indexes: readonly number[],
): Promise<void> {
  const { onEnd, onError, dontPauseDebuggerOnError } = runContext.options
  const { error, args, testIndex, isReported, interruptedCall } = failedTest

  try {
    // The test can still use what onEnd closes
    await interruptedCall?.ended
  } catch (errorAfterTimeout) {
    // If the run was aborted before the timeout, the abort can have caused this error too
    if (isReported) {
      failedTest.logError(
        'error in the test after its timeout',
        { args, testIndex },
        errorAfterTimeout,
      )
    }
  }
  if (onEnd) {
    const event: TestEndEvent<Args> = { args, testIndex, error }
    await failedTest.catchLaterError('error in onEnd', event, () =>
      onEnd(event),
    )
  }
  if (!isReported) {
    return
  }
  if (onError) {
    const event: TestErrorEvent<Args> = { error, args, testIndex }
    await failedTest.catchLaterError('error in onError', event, () =>
      onError(event),
    )
  }
  if (!dontPauseDebuggerOnError) {
    await failedTest.catchLaterError(
      'error in the repeats for the debugger',
      { args, testIndex },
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
    const testIndex = state.tests
    state.tests++
    const result = await callTest(args, testIndex, true)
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
