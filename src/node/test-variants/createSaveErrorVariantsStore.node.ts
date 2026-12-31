import * as fs from 'fs'
import * as path from 'path'
import type { Obj } from '@flemist/simple-utils'
import { calcMinifiedSize, poolFs } from '@flemist/simple-utils/node'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  SavedVariant,
  SaveErrorVariantsOptions,
  SaveErrorVariantsStore,
} from '../../common/test-variants/types'
import { createSaveErrorVariantsStore } from './createSaveErrorVariantsStore'

const DIR = `-tmp/-test/createSaveErrorVariantsStore/${process.pid}`
const DATE = Date.UTC(2024, 5, 15, 14, 30, 45)
const FILE_NAME_DEFAULT = /^2024-06-15_14-30-45_[a-z0-9]+\.json$/u

/** Creates the store of a run that begins at DATE */
function createStore<SavedArgs = Obj>(
  options?: null | Partial<SaveErrorVariantsOptions<Obj, SavedArgs>>,
): SaveErrorVariantsStore<Obj> {
  return createSaveErrorVariantsStore({ dir: DIR, ...options }, new Date(DATE))
}

function readText(fileName: string): Promise<string> {
  return fs.promises.readFile(path.join(DIR, fileName), 'utf8')
}

/** Writes each text into the file with its name. A name can have a folder inside DIR */
async function writeTexts(texts: Record<string, string>): Promise<void> {
  for (const [fileName, text] of Object.entries(texts)) {
    const filePath = path.join(DIR, fileName)
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
    await fs.promises.writeFile(filePath, text)
  }
}

describe('createSaveErrorVariantsStore', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.promises.rm(DIR, { recursive: true, force: true })
  })

  it('save: writes the args as JSON into a file with the date of the run in its name, and the next call replaces them', async () => {
    const store = createStore()
    await store.save({ a: 1, seed: 2 })
    await store.save({ a: undefined, b: ['x'] })

    const fileNames = await fs.promises.readdir(DIR)
    expect(fileNames).toEqual([expect.stringMatching(FILE_NAME_DEFAULT)])
    expect(await readText(fileNames[0])).toBe('{\n  "b": [\n    "x"\n  ]\n}')
  })

  it('save: runs that begin at the same moment have files of their own', async () => {
    await createStore().save({ a: 1 })
    await createStore().save({ a: 2 })
    expect(await fs.promises.readdir(DIR)).toHaveLength(2)
  })

  it('save: getFilePath gives a path relative to dir, an absolute one, or null for the default name, and save gives the absolute path', async () => {
    const sessionDates: Date[] = []
    async function saveTo(filePath: string | null): Promise<string> {
      const store = createStore({
        getFilePath: ({ sessionDate }) => {
          sessionDates.push(sessionDate)
          return filePath
        },
      })
      return store.save({ a: 1 })
    }

    const locations = [
      await saveTo('1.json'),
      await saveTo(path.resolve(DIR, '2.json')),
      await saveTo(null),
    ]
    expect(sessionDates.map(Number)).toEqual([DATE, DATE, DATE])
    const fileNames = await fs.promises.readdir(DIR)
    expect(fileNames).toEqual([
      '1.json',
      '2.json',
      expect.stringMatching(FILE_NAME_DEFAULT),
    ])
    expect(locations).toEqual(fileNames.map(o => path.resolve(DIR, o)))
  })

  it('getFilePath: a path that no later run reads throws at once', () => {
    function test(filePath: string): void {
      expect(() => createStore({ getFilePath: () => filePath })).toThrow(
        new Error(
          `[saveErrorVariants] the path from getFilePath (${path.resolve(DIR, filePath)}) should be that of a .json file in the folder ${path.resolve(DIR)}, but not in a folder inside it, because later runs read no other files`,
        ),
      )
    }

    test('folder/a.json')
    test('../a.json')
    test(path.resolve('a.json'))
    test('a.txt')
    test('a')
    test('')
  })

  it('save: argsToJson gives a value for the JSON, or the whole text of the file', async () => {
    async function saveBy(argsToJson: (args: Obj) => unknown): Promise<string> {
      const store = createStore({ argsToJson, getFilePath: () => 'a.json' })
      await store.save({ a: 1 })
      return readText('a.json')
    }

    expect(await saveBy(({ a }) => ({ b: Number(a) }))).toBe('{\n  "b": 1\n}')
    expect(await saveBy(({ a }) => `{"b":${a}}`)).toBe('{"b":1}')
  })

  it('save: the args of the last call stay, also when the call before takes longer', async () => {
    const store = createStore()
    await Promise.all([
      store.save({ a: 'x'.repeat(2 ** 24) }),
      store.save({ a: 1 }),
    ])
    const savedVariants = await store.load()
    expect(savedVariants.map(o => o.args)).toEqual([{ a: 1 }])
  })

  it('load: in the middle of a save, it gives the args from before, not a part of the new file', async () => {
    const store = createStore()
    await store.save({ a: 1 })

    const savedVariants: SavedVariant<Obj>[] = []
    const { writeFile } = fs.promises
    vi.spyOn(fs.promises, 'writeFile').mockImplementation(
      async (file, data, options) => {
        await writeFile(file, '{"a":')
        savedVariants.push(...(await store.load()))
        await writeFile(file, data, options)
      },
    )
    await store.save({ a: 2 })
    savedVariants.push(...(await store.load()))
    expect(savedVariants.map(o => o.args)).toEqual([{ a: 1 }, { a: 2 }])
  })

  it('load: gives the variants of the JSON files in dir, but not in its folders, the newest name first', async () => {
    await writeTexts({
      '2024-01-01_10-00-00.json': '{"a": 1}',
      '2024-01-02_10-00-00.json': '{"a": 2, "seed": 3}',
      '2024-01-01_11-00-00.json': '{}',
      '2024-01-03_10-00-00.txt': '{"a": 4}',
      'folder/2024-01-04_10-00-00.json': '{"a": 5}',
    })
    // The locations are absolute paths, although DIR is a relative one
    expect(await createStore().load()).toEqual([
      {
        args: { a: 2, seed: 3 },
        location: path.resolve(DIR, '2024-01-02_10-00-00.json'),
      },
      { args: {}, location: path.resolve(DIR, '2024-01-01_11-00-00.json') },
      {
        args: { a: 1 },
        location: path.resolve(DIR, '2024-01-01_10-00-00.json'),
      },
    ])
  })

  it('load: reads as many files at the same time as poolFs has slots, and keeps their order', async () => {
    const indexes = Array.from({ length: poolFs.heldCountMax * 2 }, (_, i) => i)
    await writeTexts(
      Object.fromEntries(indexes.map(i => [`${10 + i}.json`, `{"a": ${i}}`])),
    )
    const { readFile } = fs.promises
    let current = 0
    let max = 0
    vi.spyOn(fs.promises, 'readFile').mockImplementation(
      async (file, options) => {
        current++
        max = Math.max(max, current)
        try {
          return await readFile(file, options)
        } finally {
          current--
        }
      },
    )

    const savedVariants = await createStore().load()
    expect(savedVariants.map(o => o.args.a as number)).toEqual(
      [...indexes].reverse(),
    )
    expect(max).toBe(poolFs.heldCountMax)
  })

  it('load: gives no variants if dir is missing or has no JSON file', async () => {
    const store = createStore()
    expect(await store.load()).toEqual([])
    await writeTexts({ 'a.txt': '{}' })
    expect(await store.load()).toEqual([])
  })

  it('load: jsonToArgs turns the content of each file into args', async () => {
    await writeTexts({ 'a.json': '{"value": 42}' })
    const store = createStore({
      jsonToArgs: ({ value }: { value: number }) => ({ a: value + 1, seed: 0 }),
    })
    const savedVariants = await store.load()
    expect(savedVariants.map(o => o.args)).toEqual([{ a: 43, seed: 0 }])
  })

  it('load: for broken JSON and for an error of jsonToArgs, the error tells the path of the file', async () => {
    const message = `[saveErrorVariants] cannot load the variant from the file: ${path.resolve(DIR, 'a.json')}`
    const cause = new Error('error of jsonToArgs')
    await writeTexts({ 'a.json': '{}' })
    const store = createStore({
      jsonToArgs: () => {
        throw cause
      },
    })
    await expect(store.load()).rejects.toMatchObject({ message, cause })

    await writeTexts({ 'a.json': '{' })
    await expect(createStore().load()).rejects.toMatchObject({
      message,
      cause: expect.any(SyntaxError) as SyntaxError,
    })
  })

  it('an empty dir is the current folder, for the save and for the load', async () => {
    const dir = path.resolve(DIR)
    vi.spyOn(process, 'cwd').mockReturnValue(dir)
    const store = createStore({ dir: '', getFilePath: () => 'a.json' })
    const location = await store.save({ a: 1 })
    expect(location).toBe(path.join(dir, 'a.json'))
    expect(await store.load()).toEqual([{ args: { a: 1 }, location }])
  })

  it('load: throws if dir cannot be read for another reason than its absence', async () => {
    await writeTexts({ file: '' })
    const store = createStore({ dir: path.join(DIR, 'file') })
    await expect(store.load()).rejects.toMatchObject({ code: 'ENOTDIR' })
  })

  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./createSaveErrorVariantsStore.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(1477)
  })
})
