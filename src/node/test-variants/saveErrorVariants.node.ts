import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import { ClockMock, delay, type Obj } from '@flemist/simple-utils'
import { ClockStalled } from '../../common/test-variants/-test/helpers/ClockStalled'
import {
  createTestVariants,
  type FindBestErrorOptions,
  type SaveErrorVariantsStore,
  TestVariantsError,
  type TestVariantsResult,
  type TestVariantsRunOptions,
} from '../index'
import { createSaveErrorVariantsStore } from './createSaveErrorVariantsStore'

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

/** Gives the args that all runs have saved */
async function loadSavedArgs(): Promise<Obj[]> {
  const store = createSaveErrorVariantsStore({ dir: TEST_DIR }, new Date())
  const savedVariants = await store.load()
  return savedVariants.map(o => o.args)
}

describe('createTestVariants', () => {
  beforeEach(cleanTestDir)
  afterEach(async () => {
    vi.restoreAllMocks()
    await cleanTestDir()
  })

  describe('saveErrorVariants', () => {
    it('saves error-causing args to file', async () => {
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (a === 2) {
          throw new Error('test error')
        }
      })

      await expect(
        testFunc(
          { a: [1, 2, 3] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
          },
        ),
      ).rejects.toThrow('test error')
      expect(await loadSavedArgs()).toStrictEqual([{ a: 2 }])
    })

    it('createSaveErrorVariantsStore: null means files, and a store of the user takes their place', async () => {
      function test({ a }: { a: number }): void {
        throw new Error(`error of variant ${a}`)
      }
      const options = { saveErrorVariants: { dir: TEST_DIR }, log: false }

      const saved: { a: number }[] = []
      function createStore(): SaveErrorVariantsStore<{ a: number }> {
        return {
          load: () => [],
          save: args => {
            saved.push(args)
            return { args, location: '' }
          },
        }
      }
      await expect(
        createTestVariants(test, { createSaveErrorVariantsStore: createStore })(
          { a: [1] },
          options,
        ),
      ).rejects.toThrow('error of variant 1')
      expect(saved).toStrictEqual([{ a: 1 }])
      expect(await loadSavedArgs()).toStrictEqual([])

      await expect(
        createTestVariants(test, { createSaveErrorVariantsStore: null })(
          { a: [2] },
          options,
        ),
      ).rejects.toThrow('error of variant 2')
      expect(await loadSavedArgs()).toStrictEqual([{ a: 2 }])
    })

    it('false turns the option off', async () => {
      const calls: number[] = []
      const run = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (a === 2) {
          throw new Error('test error')
        }
      })

      await expect(
        run({ a: [1, 2, 3] }, { saveErrorVariants: false, log: false }),
      ).rejects.toThrow('test error')
      expect(calls).toStrictEqual([1, 2])
    })

    it('the default file name holds the date of clockInternal', async () => {
      const clockInternal = new ClockMock()
      clockInternal.date.setValue(Date.UTC(2024, 5, 15, 14, 30, 45))
      const testFunc = createTestVariants((_: { a: number }) => {
        throw new Error('test error')
      })

      await expect(
        testFunc(
          { a: [1] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            clockInternal,
            log: false,
          },
        ),
      ).rejects.toThrow('test error')

      const [file] = await fs.promises.readdir(TEST_DIR)
      expect(file).toMatch(/^2024-06-15_14-30-45_[a-z0-9]+\.json$/u)
    })

    it('with parallel, saves error-causing args before the run ends', async () => {
      // The last step of a save
      const rename = vi.spyOn(fs.promises, 'rename')
      const testFunc = createTestVariants(async ({ a }: { a: number }) => {
        await Promise.resolve()
        if (a === 2) {
          throw new Error('test error')
        }
      })

      await expect(
        testFunc(
          { a: [1, 2, 3] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            parallel: 2,
          },
        ),
      ).rejects.toThrow('test error')
      // Holds exclusively the calls that have ended by now
      expect(rename.mock.settledResults).toHaveLength(1)
      expect(await loadSavedArgs()).toStrictEqual([{ a: 2 }])
    })

    it('with parallel, saves only the first error, and no other test starts meanwhile', async () => {
      const calls: number[] = []
      const testFunc = createTestVariants(async ({ a }: { a: number }) => {
        calls.push(a)
        await Promise.resolve()
      })

      await expect(
        testFunc(
          { a: [1, 2, 3, 4] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            parallel: 2,
            onEnd: ({ args }) => {
              throw new Error(`error of variant ${args.a}`)
            },
          },
        ),
      ).rejects.toThrow('error of variant 1')
      expect(calls).toStrictEqual([1, 2])
      expect(await loadSavedArgs()).toStrictEqual([{ a: 1 }])
    })

    it('when error-causing args cannot be saved, gives the error of the test, with that of the save beside it', async () => {
      const testError = new Error('test error')
      const saveError = new Error('save error')

      async function test(
        parallel: number,
        findBestError: null | FindBestErrorOptions,
      ): Promise<void> {
        const testFunc = createTestVariants((_: { a: number }) =>
          Promise.reject(testError),
        )
        const variantError: unknown = await testFunc(
          { a: [1, 2, 3] },
          {
            saveErrorVariants: {
              dir: TEST_DIR,
              argsToJson: () => {
                throw saveError
              },
            },
            log: false,
            parallel,
            findBestError,
          },
        ).then(
          o => o.bestError,
          (o: unknown) => o,
        )
        expect(variantError).toBeInstanceOf(TestVariantsError)
        expect(variantError).toMatchObject({
          cause: testError,
          args: { a: 1 },
          laterErrors: [saveError],
        })
      }

      await test(1, null)
      await test(2, null)
      await test(1, { dontThrowIfError: true })
      await test(2, { dontThrowIfError: true })
    })

    it('tells as an error of the save which args later runs will not find again, and leaves the file', async () => {
      type AnyArgs = { a: unknown; b: unknown; seed?: unknown }

      class Item {
        readonly id: number
        constructor(id: number) {
          this.id = id
        }
      }

      /** Checks the run whose last variant fails first, and that a later run repeats its test only without an error of the save */
      async function test(
        templates: { a: unknown[] | (() => unknown[]); b: unknown[] },
        argNames: string,
        options?: TestVariantsRunOptions<AnyArgs>,
      ): Promise<void> {
        const tested: unknown[][] = []
        const run = createTestVariants(({ a, b, seed }: AnyArgs) => {
          tested.push([a, b, seed])
          throw new Error('test error')
        })
        const runOptions: TestVariantsRunOptions<AnyArgs> = {
          iterationModes: [{ mode: 'backward' }],
          saveErrorVariants: { dir: TEST_DIR, getFilePath: () => 'a.json' },
          log: false,
          ...options,
        }
        const variantError: unknown = await run(templates, runOptions).catch(
          (o: unknown) => o,
        )
        const { laterErrors } = variantError as TestVariantsError
        const message = `[saveErrorVariants] the variant is saved in ${path.join(TEST_DIR, 'a.json')}, but later runs cannot repeat its test, because they will not find the values of these args again: ${argNames}. What can help: argsToJson with jsonToArgs, equals, or extendTemplates`
        expect(laterErrors).toEqual(argNames ? [new Error(message)] : [])

        // The modes make no test now, so only the replay does
        await run(templates, { ...runOptions, limitTests: 0 }).catch(() => {})
        const isRepeated =
          tested.length > 1 &&
          tested[1].every((o, i) => Object.is(o, tested[0][i]))
        expect(isRepeated).toBe(argNames === '')
        await cleanTestDir()
      }

      await test({ a: [1, null], b: ['x', undefined] }, '')
      await test({ a: [{ id: 1 }, { id: 2 }], b: [[1], [2, [3]]] }, '')
      // Values that JSON cannot hold
      await test({ a: [null, Infinity], b: [[null], [undefined]] }, '')
      await test({ a: [0, -0], b: [new Set([1]), new Set([2])] }, '')

      // JSON leaves functions out, and a missing arg gets the first value
      await test({ a: [() => 1], b: [1] }, '')
      await test({ a: [() => 1, () => 2], b: [1] }, 'a')

      const items = [new Item(1), new Item(2)]
      await test({ a: items, b: items }, 'a, b')
      await test({ a: items, b: [1] }, '', {
        equals: (x: Item, y: Item) => x.id === y.id,
      })
      await test({ a: items, b: [1] }, '', {
        saveErrorVariants: {
          dir: TEST_DIR,
          argsToJson: args => ({ ...args, a: (args.a as Item).id }),
          jsonToArgs: args => ({ ...args, a: items[Number(args.a) - 1] }),
        },
      })

      // It never gives a value again
      let count = 0
      function getNewValues(): unknown[] {
        count++
        return [count]
      }
      await test({ a: getNewValues, b: [1] }, 'a')
      await test({ a: getNewValues, b: [1] }, '', {
        saveErrorVariants: { dir: TEST_DIR, extendTemplates: true },
      })

      await test({ a: [1], b: [1] }, '', { getSeed: () => NaN })
      await test({ a: [1], b: [1] }, 'seed', { getSeed: () => new Item(1) })
    })

    it('with findBestError, saves the variant of each better error into a file of its own, also one with undefined in place of null', async () => {
      const testFunc = createTestVariants((_: { a: undefined | null }) => {
        throw new Error('test error')
      })

      const result = await testFunc(
        { a: [undefined, null] },
        {
          saveErrorVariants: { dir: TEST_DIR },
          findBestError: { dontThrowIfError: true },
          iterationModes: [{ mode: 'backward' }],
          log: false,
        },
      )
      expect(result.bestError?.args).toStrictEqual({ a: undefined })

      const savedArgs = await loadSavedArgs()
      expect(savedArgs).toHaveLength(2)
      // The names of the files differ only by a random text, so their order is random too
      expect(new Set(savedArgs.map(o => o.a as null | undefined))).toEqual(
        new Set([null, undefined]),
      )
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

      await expect(
        testFunc(
          { a: [1, 2] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            abortSignal: abortController.signal,
          },
        ),
      ).rejects.toThrow('aborted by user')
      expect(await loadSavedArgs()).toStrictEqual([])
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

      await testFunc(
        { a: [1, 2] },
        {
          saveErrorVariants: { dir: TEST_DIR },
          log: false,
        },
      )

      // Saved variant a=2 replayed first, then normal iteration runs a=1, a=2
      expect(replayedArgs).toStrictEqual([2])
      expect(normalArgs).toStrictEqual([1, 2])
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

      await testFunc(
        { a: [1, 2] },
        {
          saveErrorVariants: { dir: TEST_DIR },
          limitTests: 0, // The replay is not counted
          log: false,
        },
      )

      expect(replayedSeeds).toStrictEqual([2, 3, 1])
    })

    it('replays a saved variant with undefined, also from an older file, which lacks the arg', async () => {
      const calls: (undefined | number)[] = []
      const run = createTestVariants(({ a }: { a: undefined | number }) => {
        calls.push(a)
        if (a === undefined) {
          throw new Error('test error')
        }
      })
      const options = {
        saveErrorVariants: { dir: TEST_DIR },
        log: false,
      }

      await expect(run({ a: [1, undefined, 2] }, options)).rejects.toThrow(
        'test error',
      )
      expect(calls).toStrictEqual([1, undefined])

      await expect(run({ a: [1, undefined, 2] }, options)).rejects.toThrow(
        'test error',
      )
      expect(calls.splice(0)).toStrictEqual([1, undefined, undefined])

      await cleanTestDir()
      await writeSavedVariants({})
      await expect(run({ a: [1, undefined, 2] }, options)).rejects.toThrow(
        'test error',
      )
      expect(calls).toStrictEqual([undefined])
    })

    it('replays a saved variant of templates without args, which has only a seed', async () => {
      const seeds: number[] = []
      const run = createTestVariants(({ seed }: { seed: number }) => {
        seeds.push(seed)
        if (seed === 1) {
          throw new Error('test error')
        }
      })
      const options: TestVariantsRunOptions<{ seed: number }> = {
        saveErrorVariants: { dir: TEST_DIR },
        cycles: 3,
        getSeed: ({ tests }) => tests,
        log: false,
      }

      await expect(run({}, options)).rejects.toThrow('test error')
      expect(seeds.splice(0)).toStrictEqual([0, 1])

      await expect(run({}, options)).rejects.toThrow('test error')
      expect(seeds).toStrictEqual([1])
    })

    it('an arg that a file lacks gets the first value of its template, and the log tells so', async () => {
      type ObjArg = { id: number }

      await writeSavedVariants({ a: { id: 2 } })

      const calls: number[][] = []
      const messages: string[] = []
      const testFunc = createTestVariants(
        ({ a, b }: { a: ObjArg; b: ObjArg }) => {
          calls.push([a.id, b.id])
        },
      )

      await testFunc(
        {
          a: [{ id: 1 }, { id: 2 }],
          b: [{ id: 3 }, { id: 4 }],
        },
        {
          saveErrorVariants: { dir: TEST_DIR },
          limitTests: 0, // The replay is not counted
          log: {
            func: (_type, message) => {
              messages.push(message)
            },
            format: value => JSON.stringify(value),
          },
        },
      )

      expect(calls).toStrictEqual([[2, 3]])
      expect(messages[0]).toBe(
        `[test-variants] replay, missing args get the first values of their templates; file: ${path.join(TEST_DIR, '2024-01-01_10-00-00.json')}; args: {"b":{"id":3}}`,
      )
    })

    it('rejects before the first test if files have args that the templates lack, and names these files and args', async () => {
      await writeSavedVariants(
        { a: 1, b: 2, c: 3 },
        { a: 2 },
        { a: 5, d: 4, seed: 1 },
      )

      const calls: number[] = []
      const run = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
      })

      const files = [
        `${path.join(TEST_DIR, '2024-01-03_10-00-00.json')}: d`,
        `${path.join(TEST_DIR, '2024-01-01_10-00-00.json')}: b, c`,
      ]
      const error = new Error(
        `[saveErrorVariants] the templates lack args of saved variants, so no run can test these variants. Remove the args from the files, delete the files, or set another dir if they belong to another test:\n${files.join('\n')}`,
      )
      for (const extendTemplates of [false, true]) {
        await expect(
          run(
            { a: [1, 2] },
            {
              saveErrorVariants: { dir: TEST_DIR, extendTemplates },
              log: false,
            },
          ),
        ).rejects.toThrow(error)
      }
      expect(calls).toStrictEqual([])
    })

    it('getSeed gives a new seed for each test of a saved variant whose file has none, and a saved seed stays', async () => {
      await writeSavedVariants({ a: 1 }, { a: 2, seed: 7 })

      const seeds: number[][] = []
      const testsBefore: number[] = []
      const testFunc = createTestVariants(
        ({ a, seed }: { a: number; seed: number }) => {
          seeds.push([a, seed])
        },
      )

      await testFunc(
        { a: [1, 2] },
        {
          saveErrorVariants: { dir: TEST_DIR, attemptsPerVariant: 2 },
          limitTests: 1,
          getSeed: ({ tests }) => {
            testsBefore.push(tests)
            return testsBefore.length * 10
          },
          log: false,
        },
      )

      // The last test is that of the mode
      expect(seeds).toStrictEqual([
        [1, 10],
        [1, 20],
        [2, 7],
        [2, 7],
        [1, 30],
      ])
      // The tests of saved variants do not count
      expect(testsBefore).toStrictEqual([0, 0, 0])
    })

    it('finds a plain object of a saved variant by its content, and one of a class only by jsonToArgs or equals, and tests that of the templates', async () => {
      type ObjArg = { id: number }

      class Item {
        readonly id: number
        constructor(id: number) {
          this.id = id
        }
      }

      await writeSavedVariants({ a: { id: 2 } })

      /** Gives the place of the object of each test in the list, or 0 if it is not there, such as a copy from the file */
      async function getPlaces(
        values: ObjArg[],
        options?: TestVariantsRunOptions<{ a: ObjArg }>,
      ): Promise<number[]> {
        const places: number[] = []
        const run = createTestVariants(({ a }: { a: ObjArg }) => {
          places.push(values.indexOf(a) + 1)
        })
        await run(
          { a: values },
          { saveErrorVariants: { dir: TEST_DIR }, log: false, ...options },
        )
        return places
      }

      expect(await getPlaces([{ id: 1 }, { id: 2 }])).toStrictEqual([2, 1, 2])

      const items = [new Item(1), new Item(2)]
      expect(await getPlaces(items)).toStrictEqual([1, 2])
      expect(
        await getPlaces(items, {
          saveErrorVariants: {
            dir: TEST_DIR,
            jsonToArgs: ({ a }) => ({ a: items[a.id - 1] }),
          },
        }),
      ).toStrictEqual([2, 1, 2])
      expect(
        await getPlaces(items, {
          equals: (x: ObjArg, y: ObjArg) => x.id === y.id,
        }),
      ).toStrictEqual([2, 1, 2])
    })

    it('with extendTemplates, only the replay tests a saved value that the template lacks', async () => {
      await writeSavedVariants({ a: 3 })

      const calls: number[] = []
      const templates = { a: [1, 2] }
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
      })

      await testFunc(templates, {
        saveErrorVariants: { dir: TEST_DIR, extendTemplates: true },
        log: false,
      })

      expect(calls).toStrictEqual([3, 1, 2])
      expect(templates).toStrictEqual({ a: [1, 2] })
    })

    it('with extendTemplates and useToFindBestError, the error of a saved variant limits the modes as if its value came after those of the template', async () => {
      type ThreeArgs = { a: number; b: number; c: number }

      async function test(
        findBestError: FindBestErrorOptions,
        expected: string,
      ): Promise<void> {
        await writeSavedVariants({ a: 2, b: 5, c: 2 })
        const calls: string[] = []
        const run = createTestVariants(({ a, b, c }: ThreeArgs) => {
          calls.push(`${a}-${b}-${c}`)
          if (b === 5) {
            throw new Error('error of the saved variant')
          }
        })
        const { bestError } = await run(
          {
            a: [1, 2, 3],
            b: ({ a }) => (a === 1 ? [1] : [1, 2]),
            // The same list for each a, but a new one at each call
            c: () => [1, 2, 3],
          },
          {
            saveErrorVariants: {
              dir: TEST_DIR,
              extendTemplates: true,
              useToFindBestError: true,
            },
            findBestError: { ...findBestError, dontThrowIfError: true },
            log: false,
          },
        )
        expect(calls.join(' ')).toBe(expected)
        expect(bestError?.args).toStrictEqual({ a: 2, b: 5, c: 2 })
        await cleanTestDir()
      }

      await test(
        {},
        '2-5-2 1-1-1 1-1-2 1-1-3 2-1-1 2-1-2 2-1-3 2-2-1 2-2-2 2-2-3',
      )
      await test(
        { limitArgOnError: true },
        '2-5-2 1-1-1 1-1-2 2-1-1 2-1-2 2-2-1 2-2-2',
      )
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
      })(
        { a: [1] },
        {
          saveErrorVariants: { dir: TEST_DIR, attemptsPerVariant: 3 },
          limitTests: 0, // The replay is not counted
          yieldInterval: 10,
          clockInternal,
          log: false,
        },
      )

      expect(results).toStrictEqual([false, true, true])
    })

    it('limitTime: runs all saved variants, and their time counts', async () => {
      await writeSavedVariants({ a: 1 }, { a: 2 })

      const clockInternal = new ClockMock()
      const calls: number[] = []
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        clockInternal.time.addValue(10)
      })
      await expect(
        testFunc(
          { a: [1, 2, 3] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            limitTime: 5,
            clockInternal,
            log: false,
          },
        ),
      ).rejects.toThrow('limitTime (5ms) has passed before the first test')

      expect(calls).toStrictEqual([1, 2])
    })

    it('calls onModeChange after the replay, and counts the replayed variants in its tests', async () => {
      await writeSavedVariants({ a: 2, seed: null })

      const events: string[] = []
      const testFunc = createTestVariants((_: { a: number }) => {})

      await testFunc(
        { a: [1, 2] },
        {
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
            await delay(1)
            events.push(`${tests}: ${mode.mode}`)
          },
          iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
        },
      )

      expect(events).toStrictEqual([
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
      const testFunc = createTestVariants(({ a }: { a: number }) =>
        Promise.resolve({ iterationsAsync: a * 10, iterationsSync: a }),
      )

      const result = await testFunc(
        { a: [1, 2] },
        {
          saveErrorVariants: { dir: TEST_DIR },
          log: {
            func: (type, message) => {
              if (type === 'replay' || type === 'completed') {
                messages.push(message)
              }
            },
          },
        },
      )

      expect(messages).toHaveLength(3)
      expect(messages[1]).toMatch(/replay end, tests: 1 .* async: 20,/u)
      expect(messages[2]).toMatch(/end, tests: 3 .* async: 50,/u) // 20 + 10 + 20
      expect(result.iterations).toBe(33) // 10 + 1 + 20 + 2
    })

    it('log: also the replay counts its time and memory from the start of the run, and the interval of progress begins again after it', async () => {
      await writeSavedVariants({ a: 1 }, { a: 2 }, { a: 3 })

      let megabytes = 50
      vi.spyOn(process.memoryUsage, 'rss').mockImplementation(
        () => megabytes * 2 ** 20,
      )
      const clockInternal = new ClockMock()
      const messages: string[] = []
      await createTestVariants((_: { a: number }) => {
        clockInternal.time.addValue(3000)
        megabytes++
      })(
        { a: [1, 2, 3] },
        {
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
        },
      )

      expect(messages).toStrictEqual([
        '[test-variants] replay, files: 3/3, memory: 53MB',
        '[test-variants] replay, tests: 2 (11s), maxTime: 3.0s, async: 0, memory: 54MB (+1.0MB)',
        '[test-variants] replay end, tests: 3 (15s), maxTime: 3.0s, async: 0, memory: 56MB (+6.0MB)',
        '[test-variants] start, memory: 56MB',
        '[test-variants] mode[0]: forward',
        '[test-variants] tests: 5 (20s), maxTime: 3.0s, async: 0, memory: 57MB (+1.0MB)',
        '[test-variants] end, tests: 6 (24s), maxTime: 3.0s, async: 0, memory: 59MB (+9.0MB)',
      ])
    })

    it('log: without a saved variant to test, tells only which files are skipped', async () => {
      const messages: string[] = []
      const run = createTestVariants((_: { a: number }) => {})
      const options: TestVariantsRunOptions<{ a: number }> = {
        saveErrorVariants: { dir: TEST_DIR },
        log: {
          func: (type, message) => {
            if (type === 'replay') {
              messages.push(message)
            }
          },
        },
      }

      await run({ a: [1] }, options)
      expect(messages).toStrictEqual([])

      await writeSavedVariants({ a: 5 })
      await run({ a: [1] }, options)
      expect(messages).toStrictEqual([
        `[test-variants] replay skipped, args not in template; file: ${path.join(TEST_DIR, '2024-01-01_10-00-00.json')}`,
      ])
    })

    it('log.error: an error of a template function for a saved variant is logged with the file and the args', async () => {
      await writeSavedVariants({ a: 3, b: 1 })

      const messages: string[] = []
      const run = createTestVariants((_: { a: number; b: number }) => {})
      await expect(
        run(
          {
            a: [1, 2],
            b: ({ a }) => {
              // With extendTemplates, the function gets also a saved value that its own templates do not have
              if (a === 3) {
                throw new Error('error of b')
              }
              return [1]
            },
          },
          {
            saveErrorVariants: { dir: TEST_DIR, extendTemplates: true },
            log: {
              func: (type, message) => {
                if (type === 'error') {
                  messages.push(message)
                }
              },
              format: value =>
                value instanceof Error ? value.message : JSON.stringify(value),
            },
          },
        ),
      ).rejects.toThrow('error of b')

      const filePath = path.join(TEST_DIR, '2024-01-01_10-00-00.json')
      expect(messages).toStrictEqual([
        `[test-variants] cannot find the variant of the file ${filePath} in the templates, args: {"a":3,"b":1}\nerror of b`,
      ])
    })

    it('getSeed for a saved variant: its error ends the run and is logged with the file and the args, and after its abort no test starts', async () => {
      await writeSavedVariants({ a: 1 })

      async function test(
        getSeed: () => unknown,
        options: TestVariantsRunOptions<{ a: number }>,
      ): Promise<string[]> {
        const calls: number[] = []
        const messages: string[] = []
        const testFunc = createTestVariants(({ a }: { a: number }) => {
          calls.push(a)
        })
        await expect(
          testFunc(
            { a: [1, 2] },
            {
              ...options,
              saveErrorVariants: { dir: TEST_DIR },
              getSeed,
              log: {
                func: (type, message) => {
                  if (type === 'error') {
                    messages.push(message)
                  }
                },
                format: value =>
                  value instanceof Error
                    ? value.message
                    : JSON.stringify(value),
              },
            },
          ),
        ).rejects.toThrow('error of getSeed')
        expect(calls).toStrictEqual([])
        return messages
      }

      const error = new Error('error of getSeed')
      const filePath = path.join(TEST_DIR, '2024-01-01_10-00-00.json')
      expect(
        await test(() => {
          throw error
        }, {}),
      ).toStrictEqual([
        `[test-variants] cannot create a seed for the variant of the file ${filePath}, args: {"a":1}\nerror of getSeed`,
      ])

      const abortController = new AbortControllerFast()
      expect(
        await test(() => abortController.abort(error), {
          abortSignal: abortController.signal,
        }),
      ).toStrictEqual([])
    })

    it('log.error: after the error of a test comes the file into which the run saves its variant, and after that of a saved variant the file that holds it', async () => {
      const run = createTestVariants(({ a }: { a: number }) => {
        if (a >= 2) {
          throw new Error(`error of variant ${a}`)
        }
      })

      async function getErrorLog(
        options?: TestVariantsRunOptions<{ a: number }>,
      ): Promise<string[]> {
        const messages: string[] = []
        await expect(
          run(
            { a: [1, 2, 3] },
            {
              // The log shows an absolute path also for a relative one
              saveErrorVariants: {
                dir: path.relative('.', TEST_DIR),
                getFilePath: () => 'a.json',
              },
              log: {
                func: (type, message) => {
                  if (type === 'error') {
                    messages.push(message)
                  }
                },
                format: value =>
                  value instanceof Error
                    ? value.message
                    : JSON.stringify(value),
              },
              ...options,
            },
          ),
        ).rejects.toThrow('error of variant 2')
        return messages
      }

      function getErrorMessage(a: number, tests: number): string {
        return `[test-variants] error variant: {"a":${a}}\ntests: ${tests}\nerror of variant ${a}`
      }

      const filePath = path.join(TEST_DIR, 'a.json')
      expect(await getErrorLog()).toStrictEqual([
        getErrorMessage(2, 1),
        `[test-variants] error variant saved; file: ${filePath}`,
      ])
      expect(await getErrorLog()).toStrictEqual([
        getErrorMessage(2, 0),
        `[test-variants] error variant is a saved one; file: ${filePath}`,
      ])

      await cleanTestDir()
      expect(
        await getErrorLog({
          findBestError: true,
          iterationModes: [{ mode: 'backward' }],
        }),
      ).toStrictEqual([
        getErrorMessage(3, 0),
        `[test-variants] error variant saved; file: ${filePath}`,
        getErrorMessage(2, 1),
        `[test-variants] error variant saved; file: ${filePath}`,
      ])
    })

    it('log.replay: false turns off all messages of the replay, also its progress messages', async () => {
      // The templates do not have the value 5, so the last variant is skipped
      await writeSavedVariants({ a: 1 }, { a: 2 }, { a: 5 })

      const clockInternal = new ClockMock()
      const types: string[] = []
      await createTestVariants((_: { a: number }) => {
        clockInternal.time.addValue(3000)
      })(
        { a: [1, 2, 3] },
        {
          saveErrorVariants: { dir: TEST_DIR, attemptsPerVariant: 3 },
          log: {
            replay: false,
            progress: 5000,
            func: type => {
              types.push(type)
            },
          },
          clockInternal,
        },
      )

      // The progress message is that of the run after the replay
      expect(types).toStrictEqual([
        'start',
        'modeChange',
        'progress',
        'completed',
      ])
    })

    it('useToFindBestError: after the first saved variant that fails, the run goes on with the variants before it', async () => {
      await writeSavedVariants({ a: 4 }, { a: 3 }, { a: 1 })

      const calls: number[] = []
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (a >= 3) {
          throw new Error(`error of variant ${a}`)
        }
      })

      await expect(
        testFunc(
          { a: [1, 2, 3, 4] },
          {
            saveErrorVariants: {
              dir: TEST_DIR,
              attemptsPerVariant: 2,
              useToFindBestError: true,
            },
            findBestError: true,
            log: false,
          },
        ),
      ).rejects.toThrow('error of variant 3')
      // The saved variant a=4 comes after a=3, so its error could not be better
      expect(calls).toStrictEqual([1, 1, 3, 1, 2])
    })

    it('gives the best error that the replay finds the same tests as onError', async () => {
      await writeSavedVariants({ a: 1, seed: null }, { a: 2, seed: null })

      const errorTests: number[] = []
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (a === 2) {
          throw new Error('replay error')
        }
      })

      const result = await testFunc(
        { a: [1, 2] },
        {
          saveErrorVariants: { dir: TEST_DIR, useToFindBestError: true },
          findBestError: { dontThrowIfError: true },
          log: false,
          onError: ({ tests }) => {
            errorTests.push(tests)
          },
        },
      )

      expect(errorTests).toStrictEqual([1])
      expect(result.bestError?.tests).toBe(1)
    })

    it('parallel.sequentialOnError: the variants run one at a time also after an error of a saved variant', async () => {
      await writeSavedVariants({ a: 4 })

      let runningCount = 0
      const counts: number[] = []
      const testFunc = createTestVariants(async ({ a }: { a: number }) => {
        runningCount++
        counts.push(runningCount)
        await Promise.resolve()
        runningCount--
        if (a === 4) {
          throw new Error('replay error')
        }
      })

      const result = await testFunc(
        { a: [1, 2, 3, 4] },
        {
          saveErrorVariants: { dir: TEST_DIR, useToFindBestError: true },
          findBestError: { dontThrowIfError: true },
          parallel: { count: 3, sequentialOnError: true },
          log: false,
        },
      )
      expect(counts).toStrictEqual([1, 1, 1, 1])
      expect(result.bestError?.args).toStrictEqual({ a: 4 })
    })

    it('with findBestError, saves only a best error: not the one that the replay finds, and not a later one of a parallel test', async () => {
      await writeSavedVariants({ a: 3 })

      const testFunc = createTestVariants(async (_: { a: number }) => {
        await Promise.resolve()
        throw new Error('test error')
      })

      const result = await testFunc(
        { a: [1, 2, 3] },
        {
          saveErrorVariants: { dir: TEST_DIR, useToFindBestError: true },
          findBestError: { dontThrowIfError: true },
          // After the replay, the tests of a=1 and a=2 run at the same time, and the error of a=1 comes first
          parallel: 2,
          log: false,
        },
      )

      expect(result.bestError?.args).toStrictEqual({ a: 1 })
      // The file of this run, and the one from before it
      expect(await loadSavedArgs()).toStrictEqual([{ a: 1 }, { a: 3 }])
    })

    it('the first error of a saved variant ends the run, if only one of findBestError and useToFindBestError is on, and dontThrowIfError gives it as bestError', async () => {
      await writeSavedVariants({ a: 2 })

      const calls: number[] = []
      const messageTypes: string[] = []
      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        throw new Error(`error of variant ${a}`)
      })

      async function run(
        findBestError: TestVariantsRunOptions['findBestError'],
      ): Promise<TestVariantsResult<{ a: number }>> {
        try {
          return await testVariants(
            { a: [1, 2] },
            {
              saveErrorVariants: {
                dir: TEST_DIR,
                useToFindBestError: !findBestError,
              },
              findBestError,
              log: {
                func: type => {
                  messageTypes.push(type)
                },
              },
            },
          )
        } finally {
          // If the run went on, it would test the variant a=1 too, whose error would be better
          expect(calls.splice(0)).toStrictEqual([2])
          // The files of the replay, the error, and its file, but neither a start nor an end
          expect(messageTypes.splice(0)).toStrictEqual([
            'replay',
            'error',
            'error',
          ])
        }
      }

      await expect(run(null)).rejects.toThrow('error of variant 2')
      await expect(run(true)).rejects.toThrow('error of variant 2')
      const { iterations, bestError } = await run({ dontThrowIfError: true })
      expect(iterations).toBe(0)
      expect(bestError?.message).toContain('error of variant 2')
    })

    it('throws on replay failure without saving file', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      const testFunc = createTestVariants(({ a }: { a: number }) => {
        if (a === 1) {
          throw new Error('replay error')
        }
      })

      await expect(
        testFunc(
          { a: [2, 3] },
          {
            saveErrorVariants: { dir: TEST_DIR, extendTemplates: true },
            log: false,
          },
        ),
      ).rejects.toThrow('replay error')

      // Should still have only the original file, no new file created
      const files = await fs.promises.readdir(TEST_DIR)
      expect(files).toHaveLength(1)
      expect(files[0]).toBe('2024-01-01_10-00-00.json')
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

      await expect(
        testFunc(
          { a: [1, 2] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            clockInternal: clock,
          },
        ),
      ).rejects.toThrow('replay error')
      expect(callCount).toBe(2)
    })

    it('stops the replay when abortSignal aborts, also if the running test fails then', async () => {
      await writeSavedVariants({ a: 1, seed: null }, { a: 2, seed: null })

      const abortController = new AbortControllerFast()
      const replayedArgs: number[] = []
      const testFunc = createTestVariants(({ a }: { a: number }) => {
        replayedArgs.push(a)
        abortController.abort(new Error('aborted by user'))
        throw new Error('test error')
      })

      await expect(
        testFunc(
          { a: [1, 2] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
            abortSignal: abortController.signal,
          },
        ),
      ).rejects.toThrow('aborted by user')
      expect(replayedArgs).toStrictEqual([1])
    })

    it('when abortSignal aborts in the last replayed variant, the run does not begin: no onModeChange, and no further message', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      const abortController = new AbortControllerFast()
      let modeChangeCount = 0
      const messages: string[] = []
      const testFunc = createTestVariants((_: { a: number }) => {
        abortController.abort(new Error('aborted by user'))
      })

      await expect(
        testFunc(
          { a: [1, 2] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: {
              func: (_type, message) => {
                messages.push(message)
              },
            },
            abortSignal: abortController.signal,
            onModeChange: () => {
              modeChangeCount++
            },
          },
        ),
      ).rejects.toThrow('aborted by user')
      expect(modeChangeCount).toBe(0)
      expect(messages).toHaveLength(1)
      expect(messages[0]).toMatch(/replay, files: 1\/1/u)
    })

    it('aborts the signal of the tests on replay failure', async () => {
      await writeSavedVariants({ a: 1, seed: null })

      let abortSignal!: IAbortSignalFast
      const testFunc = createTestVariants((_: { a: number }, options) => {
        abortSignal = options.abortSignal
        throw new Error('replay error')
      })

      await expect(
        testFunc(
          { a: [1, 2] },
          {
            saveErrorVariants: { dir: TEST_DIR },
            log: false,
          },
        ),
      ).rejects.toThrow('replay error')
      expect(abortSignal.aborted).toBe(true)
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
      await testFunc(
        { a: [1, 2] },
        {
          saveErrorVariants: {
            dir: TEST_DIR,
            attemptsPerVariant: 3,
          },
          log: false,
        },
      )

      // 3 replay attempts + 1 normal iteration = 4
      expect(replayCount).toBe(4)
    })
  })
})
