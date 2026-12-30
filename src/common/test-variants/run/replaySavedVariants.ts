import { compareJsonLike, type Obj } from '@flemist/simple-utils'
import type { TemplateVariant } from '../iterator/VariantsIterator'
import { TestVariantsError } from '../TestVariantsError'
import type { ArgsWithSeed } from '../types'
import { abortWithErrorLog } from './abortWithErrorLog'
import type { RunContext } from './createRunContext'
import type { SavedVariant, SaveErrorVariantsStore } from './types'

/**
 * Tests the variants of the store one at a time, in the order of the mode `forward`, until the first error. This is the
 * best error among them. It ends the run, and is thrown as a TestVariantsError. But with useToFindBestError, the run goes
 * on after the replay with the variants that can give a better error
 */
export async function replaySavedVariants<Args extends Obj>(
  runContext: RunContext<Args>,
  store: SaveErrorVariantsStore<Args>,
): Promise<void> {
  const savedVariants = await store.load()
  const variants = findVariants(runContext, savedVariants)
  if (variants.length === 0) {
    return
  }

  runContext.runLogger.logReplayStart(variants.length, savedVariants.length)
  // The sort leaves variants with the same indexes, but with other seeds, in the order of the store, the newest one first
  variants.sort((a, b) => compareJsonLike(a.indexes, b.indexes))
  for (const { args } of variants) {
    // eslint-disable-next-line no-await-in-loop -- One variant is tested after another
    const hasPassed = await testSavedVariant(runContext, args)
    if (!hasPassed) {
      // The variants after this one also come later in the order, so none of them can give a better error
      break
    }
  }
}

/**
 * Finds the saved variants among the variants of the templates. The log shows those that the templates do not give, also
 * after extendTemplates
 */
function findVariants<Args extends Obj>(
  runContext: RunContext<Args>,
  savedVariants: readonly SavedVariant<Args>[],
): TemplateVariant<Args>[] {
  const { options, variantsIterator, runLogger } = runContext
  if (options.replayOptions.extendTemplates) {
    variantsIterator.extendTemplates(savedVariants.map(o => o.args))
  }

  const variants: TemplateVariant<Args>[] = []
  for (const { args, location } of savedVariants) {
    let variant: TemplateVariant<Args> | null
    try {
      variant = variantsIterator.findByArgs(args)
    } catch (error) {
      // A template function has thrown, for example because of a value that extendTemplates has added
      runLogger.logError(
        `cannot find the variant of the file ${location} in the templates, args`,
        args,
        error,
      )
      throw error
    }
    if (variant) {
      variants.push(variant)
    } else {
      runLogger.logReplaySkipped(location)
    }
  }
  return variants
}

/**
 * Tests the variant until it fails, but not more often than attemptsPerVariant says. Returns whether it has passed. An
 * error that ends the run is thrown
 */
async function testSavedVariant<Args extends Obj>(
  runContext: RunContext<Args>,
  args: ArgsWithSeed<Args>,
): Promise<boolean> {
  const {
    options,
    callTest,
    variantsIterator,
    abortController,
    state,
    runLogger,
    yieldToEventLoop,
  } = runContext
  const { attemptsPerVariant, useToFindBestError } = options.replayOptions

  /* eslint-disable no-await-in-loop -- Each attempt begins only after the end of the one before it */
  for (let i = 0, len = attemptsPerVariant ?? 1; i < len; i++) {
    await yieldToEventLoop()
    abortController.signal.throwIfAborted()

    const { tests } = state
    state.tests++
    try {
      const result = await callTest(args, tests)
      // There is no result when the abort of the run interrupted the test
      if (result) {
        state.iterationsAsync += result.iterationsAsync
      }
    } catch (error) {
      if (!options.findBestError || !useToFindBestError) {
        // The signal of the tests gets the error of the test as its reason, as when a test of a mode ends the run
        abortWithErrorLog(abortController, error, runLogger)
        throw new TestVariantsError({ error, args, tests }, runLogger.format)
      }
      state.firstFailedTestIndex ??= tests
      state.failedTests.delete(tests)
      variantsIterator.addError({ error, args, tests })
      return false
    }
  }
  /* eslint-enable no-await-in-loop */
  return true
}
