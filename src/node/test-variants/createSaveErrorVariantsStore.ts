import * as fs from 'fs'
import * as path from 'path'
import {
  compareJsonLike,
  formatDateFileName,
  type IClock,
  type Obj,
} from '@flemist/simple-utils'
import {
  fileLock,
  generateTempFileName,
  writeFileThroughTmp,
} from '@flemist/simple-utils/node'
import type {
  SavedVariant,
  SaveErrorVariantsStore,
} from '../../common/test-variants/run/types'
import type {
  ArgsWithSeed,
  SaveErrorVariantsOptions,
} from '../../common/test-variants/types'

/** The largest radix that toString takes, so its texts are the shortest */
const RADIX_MAX = 36
const INDENT_SIZE = 2

/** Creates a store that keeps the variant of each run in a JSON file of its own */
export function createSaveErrorVariantsStore<
  Args extends Obj,
  SavedArgs = Args,
>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  clockInternal: IClock,
): SaveErrorVariantsStore<Args> {
  const { dir, getFilePath, argsToJson, jsonToArgs } = options
  const sessionDate = new Date(clockInternal.date.value())
  const filePath = path.resolve(
    dir,
    getFilePath?.({ sessionDate }) ?? generateFileName(sessionDate),
  )

  function save(args: ArgsWithSeed<Args>): Promise<void> {
    // The lock runs the calls one after another. Without it, the file could end up with the variant of an earlier call
    return fileLock({
      filePath,
      func: () => writeVariant(filePath, argsToJson ? argsToJson(args) : args),
    })
  }

  async function load(): Promise<SavedVariant<Args>[]> {
    const savedVariants: SavedVariant<Args>[] = []
    for (const location of await findSavedFiles(dir)) {
      try {
        // eslint-disable-next-line no-await-in-loop -- The files are small, and mostly few
        const text = await fs.promises.readFile(location, 'utf8')
        const json: unknown = JSON.parse(text)
        const args = jsonToArgs
          ? jsonToArgs(json as SavedArgs)
          : (json as ArgsWithSeed<Args>)
        savedVariants.push({ args, location })
      } catch (error) {
        throw new Error(
          `[saveErrorVariants] cannot load the variant from the file: ${location}`,
          { cause: error },
        )
      }
    }
    return savedVariants
  }

  return { save, load }
}

/** The random text gives runs that begin in the same second files of their own */
function generateFileName(date: Date): string {
  const randomText = Math.random().toString(RADIX_MAX).replace('0.', '')
  return `${formatDateFileName(date, 'UTC')}_${randomText}.json`
}

/** Writes the variant into the file as JSON. A text has to be JSON already, so it goes into the file as it is */
async function writeVariant(filePath: string, variant: unknown): Promise<void> {
  const text =
    typeof variant === 'string'
      ? variant
      : JSON.stringify(variant, null, INDENT_SIZE)
  // Another run can read the file at this moment. If the text went into the file directly, that run could get a part of it
  const tmpPath = path.join(path.dirname(filePath), generateTempFileName())
  await writeFileThroughTmp(filePath, tmpPath, Buffer.from(text))
}

/** Gives the paths of the JSON files in the folder. Their default names begin with the date, so the newest one is the first */
async function findSavedFiles(dir: string): Promise<string[]> {
  let fileNames: string[]
  try {
    fileNames = await fs.promises.readdir(dir)
  } catch (error) {
    // The folder appears with the first saved variant
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }
  return fileNames
    .filter(o => o.endsWith('.json'))
    .sort(compareJsonLike)
    .reverse()
    .map(o => path.join(dir, o))
}
