import * as fs from 'fs'
import * as path from 'path'
import { formatDateFileName, type Obj } from '@flemist/simple-utils'
import type {
  ArgsWithSeed,
  GenerateErrorVariantFilePathOptions,
} from 'src/common/test-variants/types'

/** Reads saved error variant files from directory, sorted by filename descending (newest first) */
export async function readErrorVariantFiles(dir: string): Promise<string[]> {
  let files: string[]
  try {
    files = await fs.promises.readdir(dir)
  } catch (err) {
    // The directory appears with the first saved variant
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw err
  }

  const jsonFiles = files
    .filter(file => file.endsWith('.json'))
    .sort((a, b) => (a > b ? -1 : a < b ? 1 : 0))

  return jsonFiles.map(file => path.join(dir, file))
}

/** Parses saved error variant file and transforms JSON to args */
export async function parseErrorVariantFile<Args extends Obj, SavedArgs>(
  filePath: string,
  jsonToArgs?: null | ((json: SavedArgs) => ArgsWithSeed<Args>),
): Promise<ArgsWithSeed<Args>> {
  const content = await fs.promises.readFile(filePath, 'utf-8')
  let json: unknown
  try {
    json = JSON.parse(content)
  } catch (err) {
    throw new Error(`[saveErrorVariants] invalid JSON in file: ${filePath}`, {
      cause: err,
    })
  }

  if (jsonToArgs) {
    try {
      return jsonToArgs(json as SavedArgs)
    } catch (err) {
      throw new Error(
        `[saveErrorVariants] jsonToArgs failed for file: ${filePath}`,
        { cause: err },
      )
    }
  }

  // When jsonToArgs is not provided, assume JSON structure matches ArgsWithSeed<Args>
  return json as ArgsWithSeed<Args>
}

/** Generates default error variant file path: YYYY-MM-DD_HH-mm-ss_<hash>.json (UTC) */
export function generateErrorVariantFilePath(
  options: GenerateErrorVariantFilePathOptions,
): string {
  const hash = Math.random().toString(36).substring(2)
  return formatDateFileName(options.sessionDate, 'UTC') + '_' + hash + '.json'
}

/** Saves error-causing args to a JSON file, overwrites if file exists */
export async function saveErrorVariantFile<Args extends Obj, SavedArgs>(
  args: Args,
  filePath: string,
  argsToJson?: null | ((args: Args) => string | SavedArgs),
): Promise<void> {
  let content: string
  if (argsToJson) {
    const result = argsToJson(args)
    if (typeof result === 'string') {
      content = result
    } else {
      content = JSON.stringify(result, null, 2)
    }
  } else {
    content = JSON.stringify(args, null, 2)
  }

  await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
  await fs.promises.writeFile(filePath, content, 'utf-8')
}
