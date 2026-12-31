import * as fs from 'fs'
import * as path from 'path'
import {
  compareJsonLike,
  formatDateFileName,
  type Obj,
  poolRunWait,
} from '@flemist/simple-utils'
import {
  fileLock,
  generateTempFileName,
  poolFs,
  writeFileThroughTmp,
} from '@flemist/simple-utils/node'
import type {
  ArgsWithSeed,
  SavedVariant,
  SaveErrorVariantsOptions,
  SaveErrorVariantsStore,
} from '../../common/test-variants/types'

/** The largest radix that toString takes, so its texts are the shortest */
const RADIX_MAX = 36
const INDENT_SIZE = 2
/** The end of the names of the saved files. A run reads no other files in the folder */
const EXTENSION = '.json'

/** Creates a store that keeps the variant of each run in a JSON file of its own */
export function createSaveErrorVariantsStore<
  Args extends Obj,
  SavedArgs = Args,
>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  sessionDate: Date,
): SaveErrorVariantsStore<Args> {
  const { getFilePath, argsToJson, jsonToArgs } = options
  // The messages about a file then show where a relative dir leads
  const dir = path.resolve(options.dir)
  const filePath = resolveFilePath(
    dir,
    getFilePath?.({ sessionDate }) ?? generateFileName(sessionDate),
  )

  async function save(args: ArgsWithSeed<Args>): Promise<string> {
    // The lock runs the calls one after another. Without it, the file could end up with the variant of an earlier call
    await fileLock({
      filePath,
      func: () => writeVariant(filePath, argsToJson ? argsToJson(args) : args),
    })
    return filePath
  }

  async function load(): Promise<SavedVariant<Args>[]> {
    const locations = await findSavedFiles(dir)
    return Promise.all(locations.map(loadVariant))
  }

  async function loadVariant(location: string): Promise<SavedVariant<Args>> {
    try {
      const text = await poolRunWait({
        pool: poolFs,
        count: 1,
        func: () => fs.promises.readFile(location, 'utf8'),
      })
      const json: unknown = JSON.parse(text)
      const args = jsonToArgs
        ? jsonToArgs(json as SavedArgs)
        : (json as ArgsWithSeed<Args>)
      return { args, location }
    } catch (error) {
      throw new Error(
        `[saveErrorVariants] cannot load the variant from the file: ${location}`,
        { cause: error },
      )
    }
  }

  return { save, load }
}

/**
 * Gives the absolute path of the file into which a run saves, from a path that can be relative to the folder. Throws if later
 * runs would not read this file. Its variant would then never be tested again, and nothing would tell so
 */
function resolveFilePath(dir: string, filePath: string): string {
  const pathResolved = path.resolve(dir, filePath)
  // Windows takes paths that differ only in the case of their letters for the same, and path.relative does so there too
  const isInDir =
    path.relative(dir, pathResolved) === path.basename(pathResolved)
  if (!isInDir || !pathResolved.endsWith(EXTENSION)) {
    throw new Error(
      `[saveErrorVariants] the path from getFilePath (${pathResolved}) should be that of a ${EXTENSION} file in the folder ${dir}, but not in a folder inside it, because later runs read no other files`,
    )
  }
  return pathResolved
}

/** The random text gives runs that begin in the same second files of their own */
function generateFileName(date: Date): string {
  const randomText = Math.random().toString(RADIX_MAX).replace('0.', '')
  return `${formatDateFileName(date, 'UTC')}_${randomText}${EXTENSION}`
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
    .filter(o => o.endsWith(EXTENSION))
    .sort(compareJsonLike)
    .reverse()
    .map(o => path.join(dir, o))
}
