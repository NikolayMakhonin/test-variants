import * as path from 'path'
import {
  compareJsonLike,
  type IClock,
  isPromiseLike,
  type Obj,
} from '@flemist/simple-utils'
import { fileLock } from '@flemist/simple-utils/node'
import type {
  ArgsWithSeed,
  SaveErrorVariantsOptions,
} from 'src/common/test-variants/types'
import type {
  SaveErrorVariantsStore,
  SaveErrorVariantsStoreReplayOptions,
} from 'src/common/test-variants/run/types'
import {
  generateErrorVariantFilePath,
  parseErrorVariantFile,
  readErrorVariantFiles,
  saveErrorVariantFile,
} from './saveErrorVariants'

/** Node.js implementation of SaveErrorVariantsStore using file system */
class SaveErrorVariantsStoreNode<
  Args extends Obj,
  SavedArgs = Args,
> implements SaveErrorVariantsStore<Args> {
  private readonly options: SaveErrorVariantsOptions<Args, SavedArgs>
  private readonly filePath: string

  constructor(
    options: SaveErrorVariantsOptions<Args, SavedArgs>,
    clockInternal: IClock,
  ) {
    this.options = options
    const sessionDate = new Date(clockInternal.date.value())
    this.filePath = path.resolve(
      options.dir,
      options.getFilePath?.({ sessionDate }) ??
        generateErrorVariantFilePath({ sessionDate }),
    )
  }

  async save(args: ArgsWithSeed<Args>): Promise<void> {
    await fileLock({
      filePath: this.filePath,
      func: () =>
        saveErrorVariantFile(args, this.filePath, this.options.argsToJson),
    })
  }

  async replay(
    options: SaveErrorVariantsStoreReplayOptions<Args>,
  ): Promise<void> {
    const {
      testRun,
      variantsIterator,
      testOptions,
      findBestErrorEnabled,
      state,
      runLogger,
      yieldToEventLoop,
    } = options
    const useToFindBestError = this.options.useToFindBestError
    const extendTemplates = this.options.extendTemplates ?? false
    const attemptsPerVariant = this.options.attemptsPerVariant ?? 1

    const indexesCache = new Map<ArgsWithSeed<Args>, number[] | null>()
    function getIndexes(args: ArgsWithSeed<Args>): number[] | null {
      let indexes = indexesCache.get(args)
      if (indexes === undefined) {
        indexes = variantsIterator.calcIndexes(args)
        indexesCache.set(args, indexes)
      }
      return indexes
    }

    const files = await readErrorVariantFiles(this.options.dir)
    if (files.length === 0) {
      return
    }

    const variants: ArgsWithSeed<Args>[] = []
    for (let i = 0, len = files.length; i < len; i++) {
      variants.push(
        await parseErrorVariantFile<Args, SavedArgs>(
          files[i],
          this.options.jsonToArgs,
        ),
      )
    }
    if (extendTemplates) {
      variantsIterator.extendTemplates(variants)
    }

    const filesArgs: ArgsWithSeed<Args>[] = []
    for (let i = 0, len = files.length; i < len; i++) {
      if (getIndexes(variants[i]) != null) {
        filesArgs.push(variants[i])
      } else {
        runLogger.logReplaySkipped(files[i])
      }
    }

    if (filesArgs.length === 0) {
      return
    }

    runLogger.logReplayStart(filesArgs.length, files.length)

    function compareArgs(a: ArgsWithSeed<Args>, b: ArgsWithSeed<Args>): number {
      return compareJsonLike(getIndexes(a), getIndexes(b))
    }

    // Sort by lexicographic order to replay best (smallest) variants first
    // Sorting in ES2018 preserves the order for equal elements.
    // Therefore, equal elements will still be in the order of the save date,
    // specified in the file name.
    filesArgs.sort(compareArgs)

    for (
      let argsIndex = 0, len = filesArgs.length;
      argsIndex < len;
      argsIndex++
    ) {
      const args = filesArgs[argsIndex]
      for (let retry = 0; retry < attemptsPerVariant; retry++) {
        await yieldToEventLoop()
        testOptions.abortSignal.throwIfAborted()

        const tests = state.tests
        state.tests++
        try {
          const promiseOrResult = testRun(args, tests, testOptions)
          const result = isPromiseLike(promiseOrResult)
            ? await promiseOrResult
            : promiseOrResult
          // There is no result when the abort of the run interrupted the test
          if (result) {
            state.iterationsAsync += result.iterationsAsync
          }
        } catch (error) {
          if (useToFindBestError && findBestErrorEnabled) {
            variantsIterator.addError({ error, args, tests })
            break
          }
          throw error
        }
      }
    }

    runLogger.logReplayEnd()
  }
}

/** Creates SaveErrorVariantsStore for Node.js environment */
export function createSaveErrorVariantsStore<
  Args extends Obj,
  SavedArgs = Args,
>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  clockInternal: IClock,
): SaveErrorVariantsStore<Args> {
  return new SaveErrorVariantsStoreNode(options, clockInternal)
}
