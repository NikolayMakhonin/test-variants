import * as fs from 'fs'
import * as path from 'path'
import {
  compareJsonLike,
  converterTypedJson,
  formatDateFileName,
  type Obj,
  poolRunWait,
  type PromiseLikeOrValue,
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

/** Creates a store that keeps each variant in a JSON file of its own */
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

  function getNextFilePath(): string {
    return resolveFilePath(
      dir,
      getFilePath?.({ sessionDate }) ?? generateFileName(sessionDate),
    )
  }

  // The path for the first save comes already now, before the first test of the run. Otherwise a wrong path of getFilePath
  // would show only after the first error, which a long run can find after hours
  let filePathNext: string | null = getNextFilePath()

  async function save(args: ArgsWithSeed<Args>): Promise<SavedVariant<Args>> {
    const filePath = filePathNext ?? getNextFilePath()
    filePathNext = null
    const text = toText(argsToJson ? argsToJson(args) : args)
    // The path can be that of a save that has not ended yet. The lock runs such calls one after another, so the file ends up
    // with the variant of the last one
    await fileLock({ filePath, func: () => writeText(filePath, text) })
    // Not from the file, because another run can have replaced it since
    return loadVariant(filePath, () => text)
  }

  async function load(): Promise<SavedVariant<Args>[]> {
    const locations = await findSavedFiles(dir)
    return Promise.all(locations.map(o => loadVariant(o, () => readText(o))))
  }

  /** Gives the variant of the file with this path. getText gives the text of the file */
  async function loadVariant(
    location: string,
    getText: () => PromiseLikeOrValue<string>,
  ): Promise<SavedVariant<Args>> {
    try {
      const json: unknown = converterTypedJson.from(JSON.parse(await getText()))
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

/** The random text tells the files of one run apart, and those of runs that begin in the same second */
function generateFileName(date: Date): string {
  const randomText = Math.random().toString(RADIX_MAX).replace('0.', '')
  return `${formatDateFileName(date, 'UTC')}_${randomText}${EXTENSION}`
}

/** Gives the variant as JSON. A text has to be JSON already, so it stays as it is */
function toText(variant: unknown): string {
  return typeof variant === 'string'
    ? variant
    : JSON.stringify(converterTypedJson.to(variant), null, INDENT_SIZE)
}

async function writeText(filePath: string, text: string): Promise<void> {
  // Another run can read the file at this moment. If the text went into the file directly, that run could get a part of it
  const tmpPath = path.join(path.dirname(filePath), generateTempFileName())
  await writeFileThroughTmp(filePath, tmpPath, Buffer.from(text))
}

async function readText(filePath: string): Promise<string> {
  return poolRunWait({
    pool: poolFs,
    count: 1,
    func: () => fs.promises.readFile(filePath, 'utf8'),
  })
}

/**
 * Gives the paths of the JSON files in the folder. Their default names begin with the date of their run, so those of the
 * newest run come first
 */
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
