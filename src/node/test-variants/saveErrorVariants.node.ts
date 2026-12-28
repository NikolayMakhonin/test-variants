import { describe, it, beforeEach, afterEach, vi } from 'vitest'
import * as assert from 'node:assert'
import * as fs from 'fs'
import * as path from 'path'
import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import { ClockMock, type Obj } from '@flemist/simple-utils'
import { createTestVariants, type FindBestErrorOptions } from '../index'
import {
  generateErrorVariantFilePath,
  readErrorVariantFiles,
  parseErrorVariantFile,
  saveErrorVariantFile,
} from './saveErrorVariants'
import { ClockStalled } from 'src/common/test-variants/-test/helpers/ClockStalled'

const TEST_DIR = path.resolve(`-tmp/-test/saveErrorVariants/${process.pid}`)

async function cleanTestDir() {
  await fs.promises.rm(TEST_DIR, { recursive: true, force: true })
}

/** Writes each variant into a file of its own, as the runs of several days would do. The first one gets the oldest file */
async function writeSavedVariants(...variants: Obj[]): Promise<void> {
  await fs.promises.mkdir(TEST_DIR, { recursive: true })
  for (let i = 0; i < variants.length; i++) {
    await fs.promises.writeFile(
      path.join(TEST_DIR, `2024-01-0${i + 1}_10-00-00.json`),
      JSON.stringify(variants[i]),
    )
  }
}

describe('test-variants > saveErrorVariants', () => {
  beforeEach(async () => {
    await cleanTestDir()
  })

  afterEach(async () => {
    await cleanTestDir()
  })

  describe('readErrorVariantFiles', () => {
    it('returns empty array when dir does not exist', async () => {
      const files = await readErrorVariantFiles(
        path.join(TEST_DIR, 'nonexistent'),
      )
      assert.deepStrictEqual(files, [])
    })

    it('returns empty array when dir is empty', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      const files = await readErrorVariantFiles(TEST_DIR)
      assert.deepStrictEqual(files, [])
    })

    it('returns json files sorted descending by filename', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      await fs.promises.writeFile(
        path.join(TEST_DIR, '2024-01-01_10-00-00.json'),
        '{}',
      )
      await fs.promises.writeFile(
        path.join(TEST_DIR, '2024-01-02_10-00-00.json'),
        '{}',
      )
      await fs.promises.writeFile(
        path.join(TEST_DIR, '2024-01-01_11-00-00.json'),
        '{}',
      )
      await fs.promises.writeFile(path.join(TEST_DIR, 'not-json.txt'), '{}')

      const files = await readErrorVariantFiles(TEST_DIR)
      assert.deepStrictEqual(files, [
        path.join(TEST_DIR, '2024-01-02_10-00-00.json'),
        path.join(TEST_DIR, '2024-01-01_11-00-00.json'),
        path.join(TEST_DIR, '2024-01-01_10-00-00.json'),
      ])
    })

    it('throws when path is not a directory', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      const filePath = path.join(TEST_DIR, 'file.txt')
      await fs.promises.writeFile(filePath, '')

      await assert.rejects(readErrorVariantFiles(filePath), {
        code: 'ENOTDIR',
      })
    })

    it('throws when the dir cannot be read for another reason than its absence', async () => {
      // No path can hold a null character
      await assert.rejects(readErrorVariantFiles('\0'), {
        code: 'ERR_INVALID_ARG_VALUE',
      })
    })
  })

  describe('parseErrorVariantFile', () => {
    it('parses json file', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      const filePath = path.join(TEST_DIR, 'test.json')
      await fs.promises.writeFile(filePath, '{"a": 1, "b": "test"}')

      const args = await parseErrorVariantFile(filePath)
      assert.deepStrictEqual(args, { a: 1, b: 'test' })
    })

    it('uses jsonToArgs transform', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      const filePath = path.join(TEST_DIR, 'test.json')
      await fs.promises.writeFile(filePath, '{"value": 42}')

      const args = await parseErrorVariantFile(
        filePath,
        (json: { value: number }) => ({
          transformed: json.value * 2,
          seed: void 0,
        }),
      )
      assert.deepStrictEqual(args, { transformed: 84, seed: void 0 })
    })

    it('throws on invalid json', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      const filePath = path.join(TEST_DIR, 'test.json')
      await fs.promises.writeFile(filePath, 'invalid json')

      await assert.rejects(parseErrorVariantFile(filePath), (err: Error) => {
        assert.match(err.message, /invalid JSON/)
        assert.ok(err.cause instanceof SyntaxError)
        return true
      })
    })

    it('throws when jsonToArgs fails', async () => {
      await fs.promises.mkdir(TEST_DIR, { recursive: true })
      const filePath = path.join(TEST_DIR, 'test.json')
      await fs.promises.writeFile(filePath, '{"a": 1}')

      const error = new Error('transform error')

      await assert.rejects(
        parseErrorVariantFile(filePath, () => {
          throw error
        }),
        (err: Error) => {
          assert.match(err.message, /jsonToArgs failed/)
          assert.strictEqual(err.cause, error)
          return true
        },
      )
    })
  })

  describe('generateErrorVariantFilePath', () => {
    it('generates filename with UTC date format and random hash', () => {
      const sessionDate = new Date('2024-06-15T14:30:45.123Z')
      const filePath = generateErrorVariantFilePath({ sessionDate })
      assert.match(filePath, /^2024-06-15_14-30-45_[a-z0-9]+\.json$/)
    })
  })

  describe('saveErrorVariantFile', () => {
    it('saves args to json file', async () => {
      const filePath = path.join(TEST_DIR, 'test.json')
      await saveErrorVariantFile({ a: 1, b: 'test' }, filePath)

      const content = await fs.promises.readFile(filePath, 'utf-8')
      assert.deepStrictEqual(JSON.parse(content), { a: 1, b: 'test' })
    })

    it('uses argsToJson transform returning object', async () => {
      const filePath = path.join(TEST_DIR, 'test.json')
      await saveErrorVariantFile({ a: 1, b: 'test' }, filePath, args => ({
        transformed: args.a * 2,
      }))

      const content = await fs.promises.readFile(filePath, 'utf-8')
      assert.deepStrictEqual(JSON.parse(content), { transformed: 2 })
    })

    it('uses argsToJson transform returning string', async () => {
      const filePath = path.join(TEST_DIR, 'test.json')
      await saveErrorVariantFile(
        { a: 1 },
        filePath,
        () => 'custom string content',
      )

      const content = await fs.promises.readFile(filePath, 'utf-8')
      assert.strictEqual(content, 'custom string content')
    })

    it('creates dir if not exists', async () => {
      const nestedDir = path.join(TEST_DIR, 'nested', 'path')
      const filePath = path.join(nestedDir, 'test.json')
      await saveErrorVariantFile({ a: 1 }, filePath)

      const stat = await fs.promises.stat(nestedDir)
      assert.ok(stat.isDirectory())
    })

    it('overwrites existing file', async () => {
      const filePath = path.join(TEST_DIR, 'test.json')
      await saveErrorVariantFile({ a: 1 }, filePath)
      await saveErrorVariantFile({ a: 2 }, filePath)

      const content = await fs.promises.readFile(filePath, 'utf-8')
      assert.deepStrictEqual(JSON.parse(content), { a: 2 })
    })
  })

  describe('integration with createTestVariants', () => {
    it('saves error-causing args to file', async () => {
      let callCount = 0
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        callCount++
        if (a === 2) {
          throw new Error('test error')
        }
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2, 3] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
          }),
        /test error/,
      )

      const files = await fs.promises.readdir(TEST_DIR)
      assert.strictEqual(files.length, 1)

      const content = await fs.promises.readFile(
        path.join(TEST_DIR, files[0]),
        'utf-8',
      )
      const savedArgs = JSON.parse(content)
      assert.strictEqual(savedArgs.a, 2)
    })

    it('the default file name holds the date of clockInternal', async () => {
      const clockInternal = new ClockMock()
      clockInternal.date.setValue(Date.UTC(2024, 5, 15, 14, 30, 45))
      const testFunc = createTestVariants((_: { a: number }) => {
        throw new Error('test error')
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1] })({
            saveErrorVariants: { dir: TEST_DIR },
            clockInternal,
            log: false,
          }),
        /test error/,
      )

      const [file] = await fs.promises.readdir(TEST_DIR)
      assert.match(file, /^2024-06-15_14-30-45_[a-z0-9]+\.json$/)
    })

    it('with parallel, saves error-causing args before the run ends', async () => {
      const writeFile = vi.spyOn(fs.promises, 'writeFile')
      const testFunc = createTestVariants(async ({ a }: { a: number }) => {
        await Promise.resolve()
        if (a === 2) {
          throw new Error('test error')
        }
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2, 3] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            parallel: 2,
          }),
        /test error/,
      )
      // Holds exclusively the calls that have ended by now
      assert.strictEqual(writeFile.mock.settledResults.length, 1)
      writeFile.mockRestore()

      const files = await readErrorVariantFiles(TEST_DIR)
      assert.strictEqual(files.length, 1)
      assert.strictEqual((await parseErrorVariantFile(files[0])).a, 2)
    })

    it('with parallel, saves only the first error, and no other test starts meanwhile', async () => {
      const calls: number[] = []
      const testFunc = createTestVariants(async ({ a }: { a: number }) => {
        calls.push(a)
        await Promise.resolve()
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2, 3, 4] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            parallel: 2,
            onEnd: ({ args }) => {
              throw new Error(`error of variant ${args.a}`)
            },
          }),
        /error of variant 1/,
      )
      assert.deepStrictEqual(calls, [1, 2])

      const files = await readErrorVariantFiles(TEST_DIR)
      assert.strictEqual(files.length, 1)
      assert.strictEqual((await parseErrorVariantFile(files[0])).a, 1)
    })

    it('throws the error of the save when error-causing args cannot be saved', async () => {
      async function test(
        parallel: number,
        findBestError: null | FindBestErrorOptions,
      ): Promise<void> {
        const testFunc = createTestVariants(async (_: { a: number }) => {
          throw new Error('test error')
        })

        await assert.rejects(
          async () =>
            testFunc({ a: [1, 2, 3] })({
              saveErrorVariants: {
                dir: TEST_DIR,
                argsToJson: () => {
                  throw new Error('save error')
                },
              },
              log: false,
              parallel,
              findBestError,
            }),
          /save error/,
        )
      }

      await test(1, null)
      await test(2, null)
      await test(1, { dontThrowIfError: true })
      await test(2, { dontThrowIfError: true })
    })

    it('with findBestError, saves a better variant that has undefined in place of null', async () => {
      const testFunc = createTestVariants((_: { a: undefined | null }) => {
        throw new Error('test error')
      })

      const result = await testFunc({ a: [undefined, null] })({
        saveErrorVariants: { dir: TEST_DIR },
        findBestError: { dontThrowIfError: true },
        iterationModes: [{ mode: 'backward' }],
        log: false,
      })
      assert.deepStrictEqual(result.bestError?.args, { a: undefined })

      const files = await readErrorVariantFiles(TEST_DIR)
      assert.strictEqual(files.length, 1)
      // JSON leaves undefined out
      assert.deepStrictEqual(await parseErrorVariantFile(files[0]), {})
    })

    it('does not save a variant that abortSignal interrupts', async () => {
      const abortController = new AbortControllerFast()
      const testFunc = createTestVariants(
        async (_: { a: number }, { abortSignal }) => {
          abortController.abort(new Error('aborted by user'))
          await Promise.resolve()
          abortSignal.throwIfAborted()
        },
      )

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            abortSignal: abortController.signal,
          }),
        /aborted by user/,
      )
      assert.deepStrictEqual(await readErrorVariantFiles(TEST_DIR), [])
    })

    it('replays saved variants before normal iteration', async () => {
      await writeSavedVariants({ a: 2, seed: null })

      const replayedArgs: number[] = []
      const normalArgs: number[] = []

      let isReplaying = true
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (isReplaying) {
          replayedArgs.push(a)
          isReplaying = false
        } else {
          normalArgs.push(a)
        }
      })

      await testFunc({ a: [1, 2] })({
        saveErrorVariants: { dir: TEST_DIR },
        log: false,
      })

      // Saved variant a=2 replayed first, then normal iteration runs a=1, a=2
      assert.deepStrictEqual(replayedArgs, [2])
      assert.deepStrictEqual(normalArgs, [1, 2])
    })

    it('replays saved variants from the smallest one, and equal variants from the newest one', async () => {
      await writeSavedVariants(
        { a: 2, seed: 1 },
        { a: 1, seed: 2 },
        { a: 2, seed: 3 },
      )

      const replayedSeeds: unknown[] = []
      const testFunc = createTestVariants(
        ({ seed }: { a: number; seed?: number }) => {
          replayedSeeds.push(seed)
        },
      )

      await testFunc({ a: [1, 2] })({
        saveErrorVariants: { dir: TEST_DIR },
        limitTests: 0, // The replay is not counted
        log: false,
      })

      assert.deepStrictEqual(replayedSeeds, [2, 3, 1])
    })

    it('replays a saved variant with undefined, which JSON leaves out', async () => {
      const calls: (undefined | number)[] = []
      const run = createTestVariants(({ a }: { a: undefined | number }) => {
        calls.push(a)
        if (a === undefined) {
          throw new Error('test error')
        }
      })({ a: [1, undefined, 2] })
      const options = {
        saveErrorVariants: { dir: TEST_DIR },
        log: false,
      }

      await assert.rejects(async () => run(options), /test error/)
      assert.deepStrictEqual(calls, [1, undefined])

      await assert.rejects(async () => run(options), /test error/)
      assert.deepStrictEqual(calls, [1, undefined, undefined])
    })

    it('skips a saved variant without an arg of the templates, and gives equals no undefined', async () => {
      type ObjArg = { id: number }

      await writeSavedVariants({ a: { id: 1 } })

      const calls: number[][] = []
      const testFunc = createTestVariants(
        ({ a, b }: { a: ObjArg; b: ObjArg }) => {
          calls.push([a.id, b.id])
        },
      )

      await testFunc({ a: [{ id: 1 }], b: [{ id: 2 }] })({
        saveErrorVariants: { dir: TEST_DIR },
        findBestError: {
          equals: (x: ObjArg, y: ObjArg) => x.id === y.id,
        },
        log: false,
      })

      assert.deepStrictEqual(calls, [[1, 2]])
    })

    it('finds an object of a saved variant in the templates only by jsonToArgs or equals', async () => {
      type ObjArg = { id: number }

      await writeSavedVariants({ a: { id: 2 } })

      const values: ObjArg[] = [{ id: 1 }, { id: 2 }]
      const calls: number[] = []
      const run = createTestVariants(({ a }: { a: ObjArg }) => {
        calls.push(a.id)
      })({ a: values })

      await run({ saveErrorVariants: { dir: TEST_DIR }, log: false })
      assert.deepStrictEqual(calls.splice(0), [1, 2])

      await run({
        saveErrorVariants: {
          dir: TEST_DIR,
          jsonToArgs: ({ a }) => ({ a: values[a.id - 1] }),
        },
        log: false,
      })
      assert.deepStrictEqual(calls.splice(0), [2, 1, 2])

      await run({
        saveErrorVariants: { dir: TEST_DIR },
        findBestError: { equals: (x: ObjArg, y: ObjArg) => x.id === y.id },
        log: false,
      })
      assert.deepStrictEqual(calls, [2, 1, 2])
    })

    it('with extendTemplates, runs a saved value that the template lacks, and leaves the given array unchanged', async () => {
      await writeSavedVariants({ a: 3 })

      const calls: number[] = []
      const templates = { a: [1, 2] }
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
      })

      await testFunc(templates)({
        saveErrorVariants: { dir: TEST_DIR, extendTemplates: true },
        log: false,
      })

      // The replay runs a=3, then the iteration runs the extended template
      assert.deepStrictEqual(calls, [3, 1, 2, 3])
      assert.deepStrictEqual(templates, { a: [1, 2] })
    })

    it('lets other events run between the replayed tests', async () => {
      await writeSavedVariants({ a: 1 })

      const clockInternal = new ClockMock()
      let isEventHandled = false
      const results: boolean[] = []
      await createTestVariants((_: { a: number }) => {
        if (results.length === 0) {
          setImmediate(() => {
            isEventHandled = true
          })
        }
        results.push(isEventHandled)
        clockInternal.time.addValue(10)
      })({ a: [1] })({
        saveErrorVariants: { dir: TEST_DIR, attemptsPerVariant: 3 },
        limitTests: 0, // The replay is not counted
        yieldInterval: 10,
        clockInternal,
        log: false,
      })

      assert.deepStrictEqual(results, [false, true, true])
    })

    it('limitTime: runs all saved variants, and their time counts', async () => {
      await writeSavedVariants({ a: 1 }, { a: 2 })

      const clockInternal = new ClockMock()
      const calls: number[] = []
      await createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        clockInternal.time.addValue(10)
      })({ a: [1, 2, 3] })({
        saveErrorVariants: { dir: TEST_DIR },
        limitTime: 5,
        clockInternal,
        log: false,
      })

      assert.deepStrictEqual(calls, [1, 2])
    })

    it('calls onModeChange after the replay, and counts the replayed variants in its tests', async () => {
      await writeSavedVariants({ a: 2, seed: null })

      const events: string[] = []
      const testFunc = createTestVariants((_: { a: number }) => {})

      await testFunc({ a: [1, 2] })({
        saveErrorVariants: { dir: TEST_DIR },
        log: {
          func: (type, message) => {
            if (type === 'modeChange') {
              events.push(message)
            }
          },
        },
        limitTests: 4, // 2 + 2 = 4 tests after the replay
        onStart: ({ args, tests }) => {
          events.push(`${tests}: a=${args.a}`)
        },
        onModeChange: async ({ mode, tests }) => {
          await new Promise(r => setTimeout(r, 1))
          events.push(`${tests}: ${mode.mode}`)
        },
        iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
      })

      assert.deepStrictEqual(events, [
        '0: a=2',
        '1: forward',
        '[test-variants] mode[0]: forward',
        '1: a=1',
        '2: a=2',
        '3: backward',
        '3: a=2',
        '4: a=1',
      ])
    })

    it('logs the async iterations of the replayed variants, and leaves them out of the result', async () => {
      await writeSavedVariants({ a: 2, seed: null })

      const messages: string[] = []
      const testFunc = createTestVariants(async ({ a }: { a: number }) => ({
        iterationsAsync: a * 10,
        iterationsSync: a,
      }))

      const result = await testFunc({ a: [1, 2] })({
        saveErrorVariants: { dir: TEST_DIR },
        log: {
          func: (type, message) => {
            if (type === 'replay' || type === 'completed') {
              messages.push(message)
            }
          },
        },
      })

      assert.strictEqual(messages.length, 3)
      assert.match(messages[1], /replay end, tests: 1 .* async: 20,/)
      assert.match(messages[2], /end, tests: 3 .* async: 50,/) // 20 + 10 + 20
      assert.strictEqual(result.iterations, 33) // 10 + 1 + 20 + 2
    })

    it('log: also the replay counts its time and memory from the start of the run, and the interval of progress begins again after it', async () => {
      await writeSavedVariants({ a: 1 }, { a: 2 }, { a: 3 })

      let megabytes = 50
      const rss = vi
        .spyOn(process.memoryUsage, 'rss')
        .mockImplementation(() => megabytes * 2 ** 20)
      const clockInternal = new ClockMock()
      const messages: string[] = []
      await createTestVariants((_: { a: number }) => {
        clockInternal.time.addValue(3000)
        megabytes++
      })({ a: [1, 2, 3] })({
        saveErrorVariants: {
          dir: TEST_DIR,
          // Reading the files takes longer than the interval of the progress messages
          jsonToArgs: args => {
            clockInternal.time.addValue(2000)
            megabytes++
            return args
          },
        },
        log: {
          progress: 5000,
          func: (_type, message) => {
            messages.push(message)
          },
        },
        clockInternal,
      })
      rss.mockRestore()

      assert.deepStrictEqual(messages, [
        '[test-variants] replay, files: 3/3, memory: 53MB',
        '[test-variants] replay, tests: 2 (11s), maxTime: 3.0s, async: 0, memory: 54MB (+1.0MB)',
        '[test-variants] replay end, tests: 3 (15s), maxTime: 3.0s, async: 0, memory: 56MB (+6.0MB)',
        '[test-variants] start, memory: 56MB',
        '[test-variants] mode[0]: forward',
        '[test-variants] tests: 5 (20s), maxTime: 3.0s, async: 0, memory: 57MB (+1.0MB)',
        '[test-variants] end, tests: 6 (24s), maxTime: 3.0s, async: 0, memory: 59MB (+9.0MB)',
      ])
    })

    it('log.replay: false turns off all messages of the replay, also its progress messages', async () => {
      // The templates do not have the value 5, so the last variant is skipped
      await writeSavedVariants({ a: 1 }, { a: 2 }, { a: 5 })

      const clockInternal = new ClockMock()
      const types: string[] = []
      await createTestVariants((_: { a: number }) => {
        clockInternal.time.addValue(3000)
      })({ a: [1, 2, 3] })({
        saveErrorVariants: { dir: TEST_DIR, attemptsPerVariant: 3 },
        log: {
          replay: false,
          progress: 5000,
          func: type => {
            types.push(type)
          },
        },
        clockInternal,
      })

      // The progress message is that of the run after the replay
      assert.deepStrictEqual(types, [
        'start',
        'modeChange',
        'progress',
        'completed',
      ])
    })

    it('gives the best error that the replay finds the same tests as onError', async () => {
      await writeSavedVariants({ a: 1, seed: null }, { a: 2, seed: null })

      const errorTests: number[] = []
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (a === 2) {
          throw new Error('replay error')
        }
      })

      const result = await testFunc({ a: [1, 2] })({
        saveErrorVariants: { dir: TEST_DIR, useToFindBestError: true },
        findBestError: { dontThrowIfError: true },
        log: false,
        onError: ({ tests }) => {
          errorTests.push(tests)
        },
      })

      assert.deepStrictEqual(errorTests, [1])
      assert.strictEqual(result.bestError?.tests, 1)
    })

    it('does not save again the best error that the replay finds, when a later error cannot replace it', async () => {
      await writeSavedVariants({ a: 2, b: 0 })

      const testFunc = createTestVariants((_: { a: number; b: unknown }) => {
        throw new Error('test error')
      })

      const result = await testFunc({
        a: [1, 2],
        // Each call creates another object, so the variant with a=1 cannot be found again
        b: ({ a }) => (a === 1 ? [{}] : [0]),
      })({
        saveErrorVariants: { dir: TEST_DIR, useToFindBestError: true },
        findBestError: { dontThrowIfError: true },
        log: false,
      })

      assert.deepStrictEqual(result.bestError?.args, { a: 2, b: 0 })
      assert.deepStrictEqual(await fs.promises.readdir(TEST_DIR), [
        '2024-01-01_10-00-00.json',
      ])
    })

    it('throws on replay failure without saving file', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (a === 1) {
          throw new Error('replay error')
        }
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [2, 3] })({
            saveErrorVariants: { dir: TEST_DIR, extendTemplates: true },
            log: false,
          }),
        /replay error/,
      )

      // Should still have only the original file, no new file created
      const files = await fs.promises.readdir(TEST_DIR)
      assert.strictEqual(files.length, 1)
      assert.strictEqual(files[0], '2024-01-01_10-00-00.json')
    })

    it('throws on replay failure also when the variant passes in its repeat in debug mode', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      let callCount = 0
      const clock = new ClockStalled()
      const testFunc = createTestVariants((_: { a: number }) => {
        callCount++
        clock.time.isStalled = callCount === 1
        if (callCount === 1) {
          throw new Error('replay error')
        }
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            clockInternal: clock,
          }),
        /replay error/,
      )
      assert.strictEqual(callCount, 2)
    })

    it('stops the replay when abortSignal aborts', async () => {
      await writeSavedVariants({ a: 1, seed: null }, { a: 2, seed: null })

      const abortController = new AbortControllerFast()
      const replayedArgs: number[] = []
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        replayedArgs.push(a)
        abortController.abort(new Error('aborted by user'))
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            abortSignal: abortController.signal,
          }),
        /aborted by user/,
      )
      assert.deepStrictEqual(replayedArgs, [1])
    })

    it('does not call onModeChange when abortSignal aborts in the last replayed variant', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      const abortController = new AbortControllerFast()
      let modeChangeCount = 0
      const testFunc = createTestVariants((_: { a: number }) => {
        abortController.abort(new Error('aborted by user'))
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            abortSignal: abortController.signal,
            onModeChange: () => {
              modeChangeCount++
            },
          }),
        /aborted by user/,
      )
      assert.strictEqual(modeChangeCount, 0)
    })

    it('aborts the signal of the tests on replay failure', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      let abortSignal!: IAbortSignalFast
      const testFunc = createTestVariants((_: { a: number }, options) => {
        abortSignal = options.abortSignal
        throw new Error('replay error')
      })

      await assert.rejects(
        async () =>
          testFunc({ a: [1, 2] })({
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
          }),
        /replay error/,
      )
      assert.strictEqual(abortSignal.aborted, true)
    })

    it('retries replay variants multiple times', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      let replayCount = 0
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (a === 1) {
          replayCount++
        }
      })

      // Saved value a=1 is in template, so it will be replayed 3 times
      // then called once more during normal iteration
      await testFunc({ a: [1, 2] })({
        saveErrorVariants: {
          dir: TEST_DIR,
          attemptsPerVariant: 3,
        },
        log: false,
      })

      // 3 replay attempts + 1 normal iteration = 4
      assert.strictEqual(replayCount, 4)
    })
  })
})
