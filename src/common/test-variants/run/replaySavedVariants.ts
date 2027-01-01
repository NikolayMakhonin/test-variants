import { compareJsonLike, type Obj } from '@flemist/simple-utils'
import { findSavedVariant } from '../iterator/helpers/savedVariant'
import { getArgNamesWithoutTemplate } from '../iterator/helpers/template'
import type { TemplateVariant } from '../iterator/types'
import type {
  ArgsWithSeed,
  SavedVariant,
  SaveErrorVariantsStore,
} from '../types'
import type { RunContext } from './createRunContext'
import { FailedTest } from './FailedTest'
import { handleFailedTest } from './handleFailedTest'

/** A saved variant with the values that the templates give for it */
type SavedTemplateVariant<Args extends Obj> = TemplateVariant<Args> &
  Pick<SavedVariant<Args>, 'location'>

/**
 * Tests the variants of the store one at a time, in the order of the mode `forward`, until the first error. This is the
 * best error among them. It ends the run, and is thrown. But with useToFindBestError, the run goes on after the replay with
 * the variants that can give a better error
 */
export async function replaySavedVariants<Args extends Obj>(
  runContext: RunContext<Args>,
  store: SaveErrorVariantsStore<Args>,
): Promise<void> {
  const savedVariants = await store.load()
  checkArgNames(runContext, savedVariants)
  const variants = findVariants(runContext, savedVariants)
  if (variants.length === 0) {
    return
  }

  runContext.runLogger.logReplayStart(variants.length, savedVariants.length)
  // The sort leaves variants with the same indexes, but with other seeds, in the order of the store, the newest one first
  variants.sort((a, b) => compareJsonLike(a.indexes, b.indexes))
  for (const variant of variants) {
    // eslint-disable-next-line no-await-in-loop -- One variant is tested after another
    const hasPassed = await testSavedVariant(runContext, variant)
    if (!hasPassed) {
      // The variants after this one also come later in the order, so none of them can give a better error
      break
    }
  }
}

/**
 * Throws an error that names each file with args that have no template. The test has lost these args since the save, or the
 * file belongs to another test. So no later run can test the variant of the file either, and nobody reads a message about
 * it in the log of a run that passes
 */
function checkArgNames<Args extends Obj>(
  { variantsIterator }: RunContext<Args>,
  savedVariants: readonly SavedVariant<Args>[],
): void {
  const files: string[] = []
  for (const { args, location } of savedVariants) {
    const names = getArgNamesWithoutTemplate(variantsIterator.templates, args)
    if (names.length > 0) {
      files.push(`${location}: ${names.join(', ')}`)
    }
  }
  if (files.length > 0) {
    throw new Error(
      `[saveErrorVariants] the templates lack args of saved variants, so no run can test these variants. Remove the args from the files, delete the files, or set another dir if they belong to another test:\n${files.join('\n')}`,
    )
  }
}

/** Finds the variant that the run should test for each saved one. The log shows the files for which there is none */
function findVariants<Args extends Obj>(
  runContext: RunContext<Args>,
  savedVariants: readonly SavedVariant<Args>[],
): SavedTemplateVariant<Args>[] {
  const { options, variantsIterator, runLogger } = runContext
  const { equals, replayOptions } = options
  const { extendTemplates } = replayOptions
  const variants: SavedTemplateVariant<Args>[] = []
  for (const { args, location } of savedVariants) {
    let variant: TemplateVariant<Args> | null
    try {
      variant = findSavedVariant(variantsIterator.templates, args, {
        equals,
        extendTemplates,
      })
    } catch (error) {
      // A template function has thrown, for example for a saved value of another arg, which only extendTemplates lets it get
      runLogger.logError(
        `cannot find the variant of the file ${location} in the templates, args`,
        args,
        error,
      )
      throw error
    }
    if (variant) {
      runLogger.logReplayMissingArgs(location, args, variant.args)
      variants.push({ ...variant, location })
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
  variant: SavedTemplateVariant<Args>,
): Promise<boolean> {
  const { indexes, location } = variant
  const { options, callTest, abortController, state, yieldToEventLoop } =
    runContext

  /* eslint-disable no-await-in-loop -- Each attempt begins only after the end of the one before it */
  const attemptsCount = options.replayOptions.attemptsPerVariant ?? 1
  for (let i = 0; i < attemptsCount; i++) {
    await yieldToEventLoop()
    const args = getTestArgs(runContext, variant)
    // Now, because getSeed can have aborted the run too
    abortController.signal.throwIfAborted()

    const testIndex = state.tests
    state.tests++
    const runningTest = state.runningTests.add(testIndex, args)
    const result = await callTest(args, testIndex)
    state.runningTests.delete(runningTest)
    if (result instanceof FailedTest) {
      await handleFailedTest(runContext, result, indexes, location)
      return false
    }
    state.iterationsAsync += result.iterationsAsync
  }
  /* eslint-enable no-await-in-loop */
  return true
}

/**
 * Gives the args for the next test of the variant. If its file has no seed, because the test had no getSeed at the time of
 * the save, each test gets a new seed, as the tests of the modes do
 */
function getTestArgs<Args extends Obj>(
  { options, runLogger }: RunContext<Args>,
  { args, location }: SavedTemplateVariant<Args>,
): ArgsWithSeed<Args> {
  if (!options.getSeed || args.seed !== undefined) {
    return args
  }
  try {
    // The tests of saved variants do not count for this index, so that the seeds of the modes do not depend on them
    return { ...args, seed: options.getSeed({ seedIndex: 0 }) }
  } catch (error) {
    runLogger.logError(
      `cannot create a seed for the variant of the file ${location}, args`,
      args,
      error,
    )
    throw error
  }
}
