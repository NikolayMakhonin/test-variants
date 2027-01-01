import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'
import {
  AbortControllerFast,
  AbortError,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  ClockMock,
  clockReal,
  delay,
  type IClock,
  type Obj,
  waitClockTimeMock,
  waitMicrotasks,
} from '@flemist/simple-utils'
import { TestVariantsError, TimeoutError } from '../index'
import { ClockStalled } from './-test/helpers/ClockStalled'
import { createErrorLog } from './-test/helpers/createErrorLog'
import { runWithClock } from './-test/helpers/runWithClock'
import { createTestVariants } from './createTestVariants'
import type {
  LimitArgOnError,
  TestVariantsLogOptions,
  TestVariantsLogType,
  TestVariantsRun,
  TestVariantsRunOptions,
  TestVariantsRunOptionsBase,
  TestVariantsTemplatesExt,
} from './types'

// Checks what the comments of types.ts promise, by whole runs. The parts of a run have tests of their own, such as
// VariantsIterator.test.ts
describe('createTestVariants', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // region createTestVariants and parameter templates

  it('static templates: give all combinations of their values, in the order of nested loops', async () => {
    const calls: { a: number; b: string; c: boolean }[] = []

    const testVariants = createTestVariants(
      ({ a, b, c }: { a: number; b: string; c: boolean }) => {
        calls.push({ a, b, c })
      },
    )

    await testVariants(
      {
        a: [1, 2],
        b: ['x', 'y'],
        c: [true, false],
      },
      { log: false },
    )

    expect(calls).toEqual([
      { a: 1, b: 'x', c: true },
      { a: 1, b: 'x', c: false },
      { a: 1, b: 'y', c: true },
      { a: 1, b: 'y', c: false },
      { a: 2, b: 'x', c: true },
      { a: 2, b: 'x', c: false },
      { a: 2, b: 'y', c: true },
      { a: 2, b: 'y', c: false },
    ])
  })

  it('options: nothing, null, and an empty object mean the defaults', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockReturnValue(undefined)
    const calls: number[] = []
    const run = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })

    for (const options of [undefined, null, {}]) {
      await run({ a: [1, 2] }, options)
      expect(calls.splice(0)).toEqual([1, 2])
      // The start, the mode, and the end
      expect(consoleLog).toHaveBeenCalledTimes(3)
      consoleLog.mockClear()
    }
  })

  it('dynamic templates: values depend on previously assigned parameters', async () => {
    const calls: { a: number; b: number; c: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b, c }: { a: number; b: number; c: number }) => {
        calls.push({ a, b, c })
      },
    )

    await testVariants(
      {
        a: [1, 2],
        b: ({ a }) => (a === 1 ? [10, 11] : [20]),
        c: ({ a, b }) => [a + b],
      },
      { log: false },
    )

    expect(calls).toEqual([
      { a: 1, b: 10, c: 11 },
      { a: 1, b: 11, c: 12 },
      { a: 2, b: 20, c: 22 },
    ])
  })

  it('templates: a further arg gives values to the others and makes more variants, and an optional arg of the test needs a template too', async () => {
    type Args = { count: number; filters?: null | string[] }
    const calls: Args[] = []
    const testVariants = createTestVariants((args: Args) => {
      calls.push(args)
    })

    await testVariants(
      {
        size: [1, 2],
        count: ({ size }) => [size * 10, size * 10 + 1],
        filters: [null],
      },
      { log: false },
    )

    expect(calls).toEqual([
      { size: 1, count: 10, filters: null },
      { size: 1, count: 11, filters: null },
      { size: 2, count: 20, filters: null },
      { size: 2, count: 21, filters: null },
    ])

    // Otherwise, the templates could have a misspelled name of this arg as a further one, and the test would run without it
    type Templates = TestVariantsTemplatesExt<Args, { size: number }>
    type WithFilters = { size: number[]; count: number[]; filters: null[] }
    expectTypeOf<WithFilters>().toExtend<Templates>()
    expectTypeOf<Omit<WithFilters, 'filters'>>().not.toExtend<Templates>()
  })

  it('dynamic templates: get only the parameters that are assigned before them, in every mode', async () => {
    for (const mode of ['forward', 'backward', 'random'] as const) {
      const templateArgs: object[] = []

      const testVariants = createTestVariants(
        (_: { a: number; b: number; c: number }) => {},
      )

      await testVariants(
        {
          a: [1, 2],
          b: args => {
            templateArgs.push({ ...args })
            return [3, 4]
          },
          c: [5, 6],
        },
        {
          log: false,
          limitTests: 8,
          iterationModes: [{ mode }],
        },
      )

      expect(templateArgs.length).toBeGreaterThan(1)
      for (const args of templateArgs) {
        expect(args).toStrictEqual({ a: expect.any(Number) as number })
      }
    }
  })

  it('dynamic templates: a read of a parameter that is not assigned before ends the run with an error that names both, in every mode', async () => {
    let tests = 0
    const testVariants = createTestVariants(
      (_: { a: number; b: number; c: number }) => {
        tests++
      },
    )

    for (const mode of ['forward', 'backward', 'random'] as const) {
      await expect(
        testVariants(
          {
            a: [1, 2],
            b: ({ a, c }) => (a < c ? [1] : [2]),
            c: [3, 4],
          },
          { log: false, iterationModes: [{ mode }] },
        ),
      ).rejects.toThrow(
        '[test-variants] the template of b reads the arg c, which does not stand before b in the templates, so it has no value yet',
      )
    }
    expect(tests).toBe(0)
  })

  it('dynamic template returning empty array: skips that branch', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push(a * 10 + b)
      },
    )

    await testVariants(
      {
        a: [1, 2, 3],
        b: ({ a }) => (a === 2 ? [] : [1, 2]),
      },
      { log: false },
    )

    expect(calls).toEqual([11, 12, 31, 32])
  })

  it('templates without args: the test runs once in each cycle, for example one that takes only a seed', async () => {
    type Args = { seed: number }

    async function getSeeds(
      options: TestVariantsRunOptionsBase<Args>,
    ): Promise<number[]> {
      const seeds: number[] = []
      const testVariants = createTestVariants(({ seed }: Args) => {
        seeds.push(seed)
        if (seed === 3) {
          throw new Error('error')
        }
      })
      await testVariants(
        {},
        {
          ...options,
          log: false,
          getSeed: ({ seedIndex }) => seedIndex,
          findBestError: { dontThrowIfError: true },
        },
      )
      return seeds
    }

    const iterationModes = [{ mode: 'random' }] as const
    expect(await getSeeds({})).toEqual([0])
    expect(await getSeeds({ cycles: 3 })).toEqual([0, 1, 2])
    expect(await getSeeds({ iterationModes, limitTests: 3 })).toEqual([0, 1, 2])
    // No other variant can give a better error
    expect(await getSeeds({ cycles: 10 })).toEqual([0, 1, 2, 3])
  })

  it('static templates: the test gets the values themselves, not their copies', async () => {
    const value = { id: 1 }
    const calls: unknown[] = []

    const testVariants = createTestVariants(({ a }: { a: unknown }) => {
      calls.push(a)
    })

    await testVariants({ a: [undefined, null, value] }, { log: false })

    expect(calls).toEqual([undefined, null, value])
    expect(calls[2]).toBe(value)
  })

  // endregion

  // region Test function return values

  it('result.iterations: each test adds 1, or the number or both counts that it returns', async () => {
    const results = [undefined, 5, { iterationsAsync: 3, iterationsSync: 7 }]
    const testVariants = createTestVariants(
      ({ index }: { index: number }) => results[index],
    )

    const { iterations } = await testVariants(
      { index: [0, 1, 2] },
      {
        log: false,
      },
    )

    expect(iterations).toBe(1 + 5 + (3 + 7))
  })

  // endregion

  // region The error of a failed test

  it('error of a test: the run rejects with a TestVariantsError, or gives it as bestError, with the args, the index, and the error of the test', async () => {
    const errorOfTest = new Error('error of the test')
    const testVariants = createTestVariants<{ a: number }>(
      ({ a }) => {
        if (a === 2) {
          throw errorOfTest
        }
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () => Promise.resolve([{ args: { a: 2 }, location: 'file' }]),
          save: args => Promise.resolve({ args, location: 'file' }),
        }),
      },
    )
    const log = createErrorLog([])

    function checkError(variantError: unknown, testIndex: number): void {
      expect(getTestError(variantError)).toBe(errorOfTest)
      expect(variantError).toMatchObject({
        // After the message of the error of the test comes the text that the log has for the variant
        message: `error of the test\n[test-variants] error variant: {"a":2}\ntest index: ${testIndex}`,
        args: { a: 2 },
        testIndex,
      })
    }

    checkError(
      await testVariants({ a: [1, 2, 3] }, { log }).catch((o: unknown) => o),
      1,
    )
    checkError(
      await testVariants({ a: [1, 2, 3] }, { log, findBestError: true }).catch(
        (o: unknown) => o,
      ),
      1,
    )
    const { bestError } = await testVariants(
      { a: [1, 2, 3] },
      {
        log,
        findBestError: { dontThrowIfError: true },
      },
    )
    checkError(bestError, 1)
    // The test of a saved variant is the first one of its run
    checkError(
      await testVariants(
        { a: [1, 2, 3] },
        { log, saveErrorVariants: { dir: '' } },
      ).catch((o: unknown) => o),
      0,
    )
  })

  it('error of a test: the save, onEnd, and onError come after its log, and an error of theirs stays beside it as one of laterErrors', async () => {
    const errorOfTest = new Error('error of the test')

    async function checkRun(
      isAsync: boolean,
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<void> {
      const messages: string[] = []

      function fail(name: string): Promise<never> {
        const error = new Error(`error of ${name}`)
        if (isAsync) {
          return Promise.reject(error)
        }
        throw error
      }

      const testVariants = createTestVariants<{ a: number }>(
        ({ a }) => {
          if (a === 2) {
            throw errorOfTest
          }
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => [],
            save: () => fail('save'),
          }),
        },
      )
      const variantError: unknown = await testVariants(
        { a: [1, 2, 3] },
        {
          log: createErrorLog(messages),
          saveErrorVariants: { dir: '' },
          onEnd: ({ error }) => (error ? fail('onEnd') : undefined),
          onError: () => fail('onError'),
          ...options,
        },
      ).catch((o: unknown) => o)

      expect(getTestError(variantError)).toBe(errorOfTest)
      expect(variantError).toMatchObject({
        message: [
          'error of the test',
          '[test-variants] error variant: {"a":2}',
          'test index: 1',
          '[test-variants] error in saveErrorVariants: error of save',
          '[test-variants] error in onEnd: error of onEnd',
          '[test-variants] error in onError: error of onError',
        ].join('\n'),
        laterErrors: ['save', 'onEnd', 'onError'].map(
          o => new Error(`error of ${o}`),
        ),
      })
      expect(messages).toEqual([
        '[test-variants] error variant: {"a":2}\ntest index: 1\n"error of the test"',
        '[test-variants] error in saveErrorVariants: {"args":{"a":2},"testIndex":1}\n"error of save"',
        '[test-variants] error in onEnd: {"args":{"a":2},"testIndex":1,"error":"error of the test"}\n"error of onEnd"',
        '[test-variants] error in onError: {"error":"error of the test","args":{"a":2},"testIndex":1}\n"error of onError"',
      ])
    }

    for (const isAsync of [false, true]) {
      for (const parallel of [1, 2]) {
        for (const findBestError of [false, true]) {
          await checkRun(isAsync, { parallel, findBestError })
        }
      }
    }
  })

  it('error of a test: stays the error of the run when func or format of the log throws at its message', async () => {
    const errorOfTest = new Error('error of the test')
    const errorOfLog = new Error('error of the log')

    function fail(): never {
      throw errorOfLog
    }

    async function checkRun(
      log: TestVariantsLogOptions,
      laterErrors: Error[],
    ): Promise<void> {
      const testVariants = createTestVariants((_: { a: number }) => {
        throw errorOfTest
      })
      const variantError: unknown = await testVariants(
        { a: [1, 2] },
        { log: { func() {}, ...log } },
      ).catch((o: unknown) => o)

      expect(getTestError(variantError)).toBe(errorOfTest)
      expect(variantError).toMatchObject({
        // The args are in the default format
        message: expect.stringMatching(
          /^error of the test\n\[test-variants\] error variant: \{\s*a: 1,?\s*\}\ntest index: 0(?:\n\[test-variants\] error in log: error of the log)+$/u,
        ) as string,
        laterErrors,
      })
    }

    await checkRun(
      {
        func: type => {
          if (type === 'error') {
            fail()
          }
        },
      },
      [errorOfLog],
    )
    // The run formats the variant for the message in the log, and then for that of its error
    await checkRun({ format: fail }, [errorOfLog, errorOfLog])
  })

  it('error of a test: ends the run also with findBestError when a template function throws while the run looks for better variants', async () => {
    for (const parallel of [1, 2]) {
      const errorOfTest = new Error('error of the test')
      const errorOfTemplate = new Error('error of the template')
      const calls: number[] = []
      const saved: unknown[] = []

      const testVariants = createTestVariants<{ a: number }>(
        ({ a }) => {
          calls.push(a)
          throw errorOfTest
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => [],
            save: args => {
              saved.push(args)
              return { args, location: 'file' }
            },
          }),
        },
      )
      const variantError: unknown = await testVariants(
        {
          a: [1, 2, 3],
          b: () => {
            if (calls.length > 0) {
              throw errorOfTemplate
            }
            return [1]
          },
        },
        {
          log: false,
          parallel,
          iterationModes: [{ mode: 'backward' }],
          findBestError: { dontThrowIfError: true },
          saveErrorVariants: { dir: '' },
        },
      ).catch((o: unknown) => o)

      expect(getTestError(variantError)).toBe(errorOfTest)
      // The function also throws when the run checks whether later runs can find the saved variant again
      expect(variantError).toMatchObject({
        laterErrors: [errorOfTemplate, errorOfTemplate],
      })
      expect((variantError as TestVariantsError).message).toContain(
        '\n[test-variants] error in findBestError: error of the template\n[test-variants] error in saveErrorVariants: error of the template',
      )
      expect(calls).toEqual([3])
      expect(saved).toEqual([{ a: 3, b: 1 }])
    }
  })

  it('error of a test: with findBestError, stays the error of the run also when a template function, getSeed, or onModeChange throws later', async () => {
    const errorOfTest = new Error('error of the test')
    const errorLater = new Error('later error')
    let abortSignal!: IAbortSignalFast
    const testVariants = createTestVariants<{ a: number }>(({ a }, options) => {
      abortSignal = options.abortSignal
      if (a === 2) {
        throw errorOfTest
      }
    })

    function fail(): never {
      throw errorLater
    }

    async function checkRun(
      b: ({ a }: { a: number }) => number[],
      options: TestVariantsRunOptions<{ a: number }>,
      textLater: string,
    ): Promise<void> {
      for (const parallel of [1, 2]) {
        for (const dontThrowIfError of [false, true]) {
          const messages: string[] = []
          const variantError: unknown = await testVariants(
            { a: [1, 2, 3], b },
            {
              parallel,
              findBestError: { dontThrowIfError },
              iterationModes: [{ mode: 'backward' }],
              log: createErrorLog(messages),
              ...options,
            },
          ).catch((o: unknown) => o)

          expect(getTestError(variantError)).toBe(errorOfTest)
          expect(variantError).toMatchObject({
            args: { a: 2, b: 1 },
            laterErrors: [errorLater],
          })
          expect((variantError as TestVariantsError).message).toMatch(
            new RegExp(`\n\\[test-variants\\] ${textLater}: later error$`, 'u'),
          )
          expect(messages).toHaveLength(2)
          expect(abortSignal.reason).toBe(errorLater)
        }
      }
    }

    await checkRun(
      ({ a }) => (a === 1 ? fail() : [1]),
      {},
      'error at the next variant',
    )
    await checkRun(
      () => [1],
      { getSeed: ({ seedIndex }) => (seedIndex === 2 ? fail() : seedIndex) },
      'error at the next variant',
    )
    await checkRun(
      () => [1],
      {
        iterationModes: [
          { mode: 'backward', limitTests: 2 },
          { mode: 'forward' },
        ],
        onModeChange: ({ modeIndex }) => {
          if (modeIndex === 1) {
            fail()
          }
        },
      },
      'error in onModeChange',
    )
  })

  it('error of a test: with findBestError, stays the error of the run also when getSeed throws the error of another run, or aborts the run and throws another error than the reason', async () => {
    async function checkRun(
      errorOfSeed: Error,
      abortController?: AbortControllerFast,
    ): Promise<void> {
      const errorOfTest = new Error('error of the test')
      const variantError: unknown = await createTestVariants(
        ({ a }: { a: number }) => {
          if (a === 2) {
            throw errorOfTest
          }
        },
      )(
        { a: [1, 2, 3] },
        {
          log: false,
          findBestError: true,
          iterationModes: [{ mode: 'backward' }],
          abortSignal: abortController?.signal,
          getSeed: ({ seedIndex }) => {
            // After the tests of a=3 and a=2
            if (seedIndex === 2) {
              abortController?.abort(new Error('reason of the abort'))
              throw errorOfSeed
            }
          },
        },
      ).catch((o: unknown) => o)

      expect(getTestError(variantError)).toBe(errorOfTest)
      const { laterErrors } = variantError as TestVariantsError
      expect(laterErrors).toHaveLength(1)
      expect(laterErrors[0]).toBe(errorOfSeed)
    }

    const errorOfOtherRun: unknown = await createTestVariants(() => {
      throw new Error('error of the test of the other run')
    })({}, { log: false }).catch((o: unknown) => o)
    await checkRun(errorOfOtherRun as TestVariantsError)
    await checkRun(new Error('error of getSeed'), new AbortControllerFast())
  })

  it('error of a test: the run saves the variant right after the message about it, before the callbacks and the repeats in the debugger', async () => {
    for (const findBestError of [false, true]) {
      const events: string[] = []
      const clock = new ClockStalled()

      const testVariants = createTestVariants<{ a: number }>(
        ({ a }) => {
          // The user stays in the debugger after the first failure, but not after that of the repeat
          clock.time.isStalled = a === 2 && !events.includes('test 2')
          events.push(`test ${a}`)
          if (a === 2) {
            throw new Error('error of the test')
          }
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => [],
            save: async args => {
              events.push('save starts')
              await delay(1)
              events.push('save ends')
              return { args, location: 'file' }
            },
          }),
        },
      )
      await expect(
        testVariants(
          { a: [1, 2, 3] },
          {
            log: { ...createErrorLog(events), format: () => '' },
            clockInternal: clock,
            findBestError,
            saveErrorVariants: { dir: '' },
            onEnd: ({ args }) => {
              events.push(`onEnd ${args.a}`)
            },
            onError: ({ args }) => {
              events.push(`onError ${args.a}`)
            },
          },
        ),
      ).rejects.toThrow('error of the test')

      expect(events).toEqual([
        'test 1',
        'onEnd 1',
        'test 2',
        '[test-variants] error variant: \ntest index: 1\n',
        'save starts',
        'save ends',
        '[test-variants] error variant saved; file: file',
        'onEnd 2',
        'onError 2',
        'test 2',
        'onEnd 2',
      ])
    }
  })

  // endregion

  // region createSaveErrorVariantsStore

  it('createSaveErrorVariantsStore: a run with saveErrorVariants keeps its variants in this store, and another run does not create it', async () => {
    const saved: { a: number }[] = [{ a: 3 }]
    const stores: unknown[] = []
    const calls: number[] = []
    const testVariants = createTestVariants(
      ({ a }: { a: number }) => {
        calls.push(a)
        if (a === 2) {
          throw new Error('error of the test')
        }
      },
      {
        createSaveErrorVariantsStore: (options, dateStart) => {
          stores.push([options, dateStart.getTime()])
          // Without promises, as a store over localStorage would be
          return {
            load: () => saved.map(args => ({ args, location: 'place' })),
            save: args => {
              saved.unshift(args)
              return { args, location: 'place' }
            },
          }
        },
      },
    )

    async function getCalls(
      options?: TestVariantsRunOptions<{ a: number }>,
    ): Promise<number[]> {
      await expect(
        testVariants({ a: [1, 2, 3] }, { log: false, ...options }),
      ).rejects.toThrow('error of the test')
      return calls.splice(0)
    }

    expect(await getCalls()).toEqual([1, 2])
    expect(stores).toEqual([])

    const clockInternal = new ClockMock()
    clockInternal.date.setValue(1000)
    const saveErrorVariants = { dir: 'any text for the store' }
    const options = { saveErrorVariants, clockInternal }
    expect(await getCalls(options)).toEqual([3, 1, 2])
    expect(stores).toEqual([[saveErrorVariants, 1000]])
    expect(saved).toEqual([{ a: 2 }, { a: 3 }])
    expect(await getCalls(options)).toEqual([2])
  })

  it('createSaveErrorVariantsStore: without it, saveErrorVariants does nothing', async () => {
    // The entry for Node.js passes a store of files in these cases, but this is the function of the common entry
    for (const options of [
      undefined,
      null,
      {},
      { createSaveErrorVariantsStore: null },
    ]) {
      const testVariants = createTestVariants((_: { a: number }) => {}, options)
      const { iterations } = await testVariants(
        { a: [1, 2] },
        { log: false, saveErrorVariants: { dir: '' } },
      )
      expect(iterations).toBe(2)
    }
  })

  // endregion

  // region Waits for other events

  it('yieldInterval: after this many milliseconds, 1000 by default, the run waits for other events before its next test', async () => {
    async function countTestsBeforeEvent(
      isAsync: boolean,
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<number> {
      const clockInternal = new ClockMock()
      let tests = 0
      let testsBeforeEvent = 0

      const testVariants = createTestVariants((_: { a: number }) => {
        tests++
        clockInternal.time.addValue(400)
        return isAsync ? Promise.resolve() : undefined
      })

      void waitMicrotasks().then(() => {
        testsBeforeEvent = tests
      })
      await testVariants(
        { a: [1, 2, 3, 4, 5, 6] },
        {
          log: false,
          clockInternal,
          ...options,
        },
      )

      return testsBeforeEvent
    }

    for (const isAsync of [false, true]) {
      expect(
        await countTestsBeforeEvent(isAsync, { yieldInterval: 1600 }),
      ).toBe(4)
      for (const yieldInterval of [undefined, null, 1000]) {
        expect(await countTestsBeforeEvent(isAsync, { yieldInterval })).toBe(3)
      }
      expect(await countTestsBeforeEvent(isAsync, { yieldInterval: 0 })).toBe(1)
      // Without these waits, the event comes at the end of the run
      expect(
        await countTestsBeforeEvent(isAsync, { yieldInterval: Infinity }),
      ).toBe(6)
    }
    // Here all tests start before the first of them ends, the fourth one after 1200 ms
    expect(await countTestsBeforeEvent(true, { parallel: true })).toBe(4)
  })

  it('sync tests run inside of the call, before it returns the promise, until the run waits for other events', async () => {
    const calls: number[] = []
    const promise = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })({ a: [1, 2, 3] }, { log: false, onModeChange: () => {} })

    expect(calls).toEqual([1, 2, 3])
    await promise
  })

  it('the run lets waiting events run before its end, so that short runs in a row do not block them', async () => {
    let isEventHandled = false
    void waitMicrotasks().then(() => {
      isEventHandled = true
    })

    await createTestVariants(() => {})({ a: [1] }, { log: false })

    expect(isEventHandled).toBe(true)
  })

  // endregion

  // region Log options

  it('log.func: gets the type and the message of each event of a run', async () => {
    const logs: [type: TestVariantsLogType, message: string][] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) {
        throw new Error('error of test')
      }
    })

    await testVariants(
      { a: [1, 2, 3] },
      {
        log: {
          func: (type, message) => {
            logs.push([type, message])
          },
        },
        findBestError: { dontThrowIfError: true },
      },
    )

    expect(logs).toEqual([
      ['start', expect.stringContaining('[test-variants] start')],
      ['modeChange', '[test-variants] mode[0]: forward'],
      ['error', expect.stringContaining('Error: error of test')],
      ['completed', expect.stringContaining('[test-variants] end, tests: 2 (')],
    ])
  })

  it('log: with false, the run writes nothing, also when a test and a callback fail, while null, true, and an empty object mean the default', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockReturnValue(undefined)

    async function countMessages(
      log: TestVariantsRunOptions['log'],
    ): Promise<number> {
      const testVariants = createTestVariants(() => {
        throw new Error('error of test')
      })
      await expect(
        testVariants(
          { a: [1, 2] },
          {
            log,
            onError: () => {
              throw new Error('error of onError')
            },
          },
        ),
      ).rejects.toThrow('error of onError')
      const count = consoleLog.mock.calls.length
      consoleLog.mockClear()
      return count
    }

    expect(await countMessages(false)).toBe(0)
    for (const log of [null, true, {}]) {
      // The start, the mode, and the two errors
      expect(await countMessages(log)).toBe(4)
    }

    await createTestVariants(() => {})({ a: [1, 2] }, { log: false })
    expect(consoleLog).not.toHaveBeenCalled()
  })

  it('log, type modeChange: the first mode is logged at the start, later modes only together with a progress message', async () => {
    // Each test takes 10 ms, so the only progress message comes before the sixth test
    async function getLogs(
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<string[]> {
      const clockInternal = new ClockMock()
      const logs: string[] = []
      await createTestVariants((_: { a: number }) => {
        clockInternal.time.addValue(10)
      })(
        { a: [1, 2] },
        {
          log: {
            progressInterval: 45,
            func: (type, message) => {
              logs.push(type === 'modeChange' ? message : type)
            },
          },
          clockInternal,
          ...options,
        },
      )
      return logs
    }

    expect(
      await getLogs({
        iterationModes: [
          { mode: 'forward' },
          { mode: 'backward' },
          { mode: 'forward' },
        ],
      }),
    ).toEqual([
      'start',
      '[test-variants] mode[0]: forward',
      '[test-variants] mode[2]: forward',
      'progress',
      'completed',
    ])
    // The only mode has a new turn in each cycle, but the log has shown it already
    expect(await getLogs({ cycles: 4 })).toEqual([
      'start',
      '[test-variants] mode[0]: forward',
      'progress',
      'completed',
    ])
  })

  it('log.progressInterval: a progress message comes each time after it, 5000 ms by default, and none with Infinity', async () => {
    async function getTestsAtMessages(
      progressInterval: null | undefined | number,
    ): Promise<number[]> {
      const clockInternal = new ClockMock()
      const testsAtMessages: number[] = []
      let tests = 0
      await createTestVariants(() => {
        tests++
        clockInternal.time.addValue(1000)
      })(
        { a: Array.from({ length: 12 }, (_, i) => i) },
        {
          log: {
            progressInterval,
            func: type => {
              if (type === 'progress') {
                testsAtMessages.push(tests)
              }
            },
          },
          // These waits would take seconds in WebKit
          yieldInterval: Infinity,
          clockInternal,
        },
      )
      return testsAtMessages
    }

    for (const progressInterval of [null, undefined, 5000]) {
      expect(await getTestsAtMessages(progressInterval)).toEqual([5, 10])
    }
    expect(await getTestsAtMessages(3000)).toEqual([3, 6, 9, 12])
    expect(await getTestsAtMessages(Infinity)).toEqual([])
  })

  it('log, type progress: the messages come also while an async test runs, and name it once if it runs for a whole interval', async () => {
    const clockInternal = new ClockMock()
    const messages: string[] = []

    await runWithClock(clockInternal, () =>
      createTestVariants(async (_: { a: number; seed: number }) => {
        await delay(12_000, null, clockInternal)
      })(
        { a: [1, 2] },
        {
          getSeed: ({ seedIndex }) => seedIndex,
          log: {
            func: (_type, message) => {
              messages.push(message.split('),')[0])
            },
            format: o => JSON.stringify(o),
          },
          // While the run waited for other events, this clock would move on to the next message
          yieldInterval: Infinity,
          clockInternal,
        },
      ),
    )

    expect(messages.slice(2)).toEqual([
      '[test-variants] tests: 1 (5.0s',
      '[test-variants] tests: 1 (10s',
      '[test-variants] still running after 5.0s, variant: {"a":1,"seed":0}\ntest index: 0',
      '[test-variants] tests: 2 (15s',
      '[test-variants] tests: 2 (20s',
      '[test-variants] still running after 5.0s, variant: {"a":2,"seed":1}\ntest index: 1',
      '[test-variants] end, tests: 2 (24s',
    ])
  })

  it('log, type progress: a test counts as running until the end of its last callback, and one of a saved variant is named too', async () => {
    type Step = 'onStart' | 'test' | 'onEnd' | 'onError'

    // One step of the test takes 12 s, and the others hardly any time
    async function getNamedTests(
      longStep: Step,
      options?: TestVariantsRunOptions<{ a: number }>,
    ): Promise<string[]> {
      const clockInternal = new ClockMock()
      const messages: string[] = []

      function runStep(step: Step): Promise<void> {
        return delay(step === longStep ? 12_000 : 1, null, clockInternal)
      }

      const testVariants = createTestVariants<{ a: number }>(
        async () => {
          await runStep('test')
          throw new Error('error of the test')
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => Promise.resolve([{ args: { a: 1 }, location: 'file' }]),
            save: args => Promise.resolve({ args, location: 'file' }),
          }),
        },
      )
      const { caughtError } = await runWithClock(clockInternal, () =>
        testVariants(
          { a: [1] },
          {
            onStart: async () => {
              await runStep('onStart')
            },
            onEnd: async () => {
              await runStep('onEnd')
            },
            onError: async () => {
              await runStep('onError')
            },
            log: {
              func: (_type, message) => {
                messages.push(message)
              },
              format: o => JSON.stringify(o),
            },
            yieldInterval: Infinity,
            clockInternal,
            ...options,
          },
        ),
      )
      expect(getTestError(caughtError)).toEqual(new Error('error of the test'))
      return messages.filter(o => o.includes('still running'))
    }

    const expected = [
      '[test-variants] still running after 5.0s, variant: {"a":1}\ntest index: 0',
    ]
    for (const step of ['onStart', 'test', 'onEnd', 'onError'] as const) {
      expect(await getNamedTests(step)).toEqual(expected)
      // The error of the saved variant ends the run before its first mode
      expect(
        await getNamedTests(step, { saveErrorVariants: { dir: '' } }),
      ).toEqual(expected)
    }
  })

  it('log, type progress: with findBestError, a failed test does not count as running any more while the next one runs', async () => {
    const clockInternal = new ClockMock()
    const messages: string[] = []
    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      if (a === 2) {
        throw new Error('error of the test')
      }
      await delay(12_000, null, clockInternal)
    })

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1, 2] },
        {
          iterationModes: [{ mode: 'backward' }],
          findBestError: true,
          log: {
            func: (_type, message) => {
              messages.push(message)
            },
            format: o => JSON.stringify(o),
          },
          yieldInterval: Infinity,
          clockInternal,
        },
      ),
    )
    expect(getTestError(caughtError)).toEqual(new Error('error of the test'))
    expect(messages.filter(o => o.includes('still running'))).toEqual([
      '[test-variants] still running after 5.0s, variant: {"a":1}\ntest index: 1',
    ])
  })

  it('log, type progress: no timer of the messages is left after an error has ended the run', async () => {
    const clockInternal = new ClockMock()
    const testVariants = createTestVariants(() => {
      throw new Error('error')
    })

    await expect(
      testVariants({ a: [1] }, { clockInternal, log: { func() {} } }),
    ).rejects.toThrow('error')
    expect(clockInternal.time.queueSize).toBe(0)
  })

  it('log, type progress: an error of func in such a message ends the run with this error, as in every other message', async () => {
    const error = new Error('error of func')
    const clockInternal = new ClockMock()
    const calls: number[] = []

    const promise = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        calls.push(a)
        // Until the run aborts the signal
        await new Promise<void>(resolve => {
          abortSignal.subscribe(() => {
            resolve()
          })
        })
      },
    )(
      { a: [1, 2] },
      {
        log: {
          func: type => {
            if (type === 'progress') {
              throw error
            }
          },
        },
        clockInternal,
      },
    )
    // With this clock, an error that leaves the callback of a timer comes out here
    clockInternal.time.addValue(5000)

    await expect(promise).rejects.toBe(error)
    expect(calls).toEqual([1])
    expect(clockInternal.time.queueSize).toBe(0)
  })

  it('log, type progress: with findBestError, an error of func in such a message after an error of a test ends the run, and stays beside that of the test, like an error of a subscriber at this abort', async () => {
    const error = new Error('error of func')
    const errorOfTest = new Error('error of the test')
    const clockInternal = new ClockMock()
    const testVariants = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        if (a === 2) {
          throw errorOfTest
        }
        // Until the run aborts the signal
        await new Promise<void>(resolve => {
          abortSignal.subscribe(() => {
            resolve()
          })
          subscribeWithError(abortSignal)
        })
      },
    )

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1, 2] },
        {
          iterationModes: [{ mode: 'backward' }],
          findBestError: true,
          log: {
            func: type => {
              if (type === 'progress') {
                throw error
              }
            },
          },
          clockInternal,
        },
      ),
    )
    expect(getTestError(caughtError)).toBe(errorOfTest)
    expect(caughtError).toMatchObject({
      args: { a: 2 },
      laterErrors: [error, new Error('error of the subscriber')],
    })
    expect((caughtError as TestVariantsError).message).toContain(
      '\n[test-variants] error in log: error of func',
    )
  })

  it('log, type start: an error of func in this message after a saved variant has failed is one of laterErrors', async () => {
    const error = new Error('error of func')
    const errorOfOnEnd = new Error('error of onEnd')
    const errorOfTest = new Error('error of the test')
    const testVariants = createTestVariants<{ a: number }>(
      ({ a }) => {
        if (a === 2) {
          throw errorOfTest
        }
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () => [{ args: { a: 2 }, location: 'file' }],
          save: args => ({ args, location: 'file' }),
        }),
      },
    )

    const variantError: unknown = await testVariants(
      { a: [1, 2] },
      {
        log: {
          func: type => {
            if (type === 'start') {
              throw error
            }
          },
        },
        findBestError: true,
        saveErrorVariants: { dir: '', useToFindBestError: true },
        // Called only for the saved variant, because the run ends before its first test of a mode
        onEnd: () => {
          throw errorOfOnEnd
        },
      },
    ).catch((o: unknown) => o)
    expect(getTestError(variantError)).toBe(errorOfTest)
    expect(variantError).toMatchObject({ laterErrors: [errorOfOnEnd, error] })
    expect((variantError as TestVariantsError).message).toContain(
      '\n[test-variants] error that has ended the run: error of func',
    )
  })

  it('log, type progress: an error of func in such a message while onEnd of a failed test lasts is one of laterErrors', async () => {
    const error = new Error('error of func')
    const errorOfTest = new Error('error of the test')
    const clockInternal = new ClockMock()
    const testVariants = createTestVariants(() => {
      throw errorOfTest
    })

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1, 2] },
        {
          log: {
            func: type => {
              if (type === 'progress') {
                throw error
              }
            },
          },
          onEnd: () => delay(6000, null, clockInternal),
          clockInternal,
        },
      ),
    )
    expect(getTestError(caughtError)).toBe(errorOfTest)
    expect(caughtError).toMatchObject({ laterErrors: [error] })
  })

  it('log, type error: an error of the test and an error of a callback are both logged', async () => {
    async function getErrorLogs(
      callbackName: 'onStart' | 'onEnd' | 'onError' | 'onModeChange',
      isAsync: boolean,
    ): Promise<string[]> {
      const messages: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        if (a === 2) {
          throw new Error('error of test')
        }
      })

      await expect(
        testVariants(
          { a: [1, 2] },
          {
            log: createErrorLog(messages),
            [callbackName]: (event: { args?: { a: number } }) => {
              if (event.args?.a === 1) {
                return undefined
              }
              const error = new Error('error of callback')
              if (isAsync) {
                return Promise.reject(error)
              }
              throw error
            },
          },
        ),
      ).rejects.toThrow('error of callback')

      return messages
    }

    const errorOfTest =
      '[test-variants] error variant: {"a":2}\ntest index: 1\n"error of test"'

    for (const isAsync of [false, true]) {
      expect(await getErrorLogs('onStart', isAsync)).toEqual([
        '[test-variants] error in onStart: {"args":{"a":2},"testIndex":1}\n"error of callback"',
      ])
      expect(await getErrorLogs('onEnd', isAsync)).toEqual([
        errorOfTest,
        '[test-variants] error in onEnd: {"args":{"a":2},"testIndex":1,"error":"error of test"}\n"error of callback"',
      ])
      expect(await getErrorLogs('onError', isAsync)).toEqual([
        errorOfTest,
        '[test-variants] error in onError: {"error":"error of test","args":{"a":2},"testIndex":1}\n"error of callback"',
      ])
      expect(await getErrorLogs('onModeChange', isAsync)).toEqual([
        '[test-variants] error in onModeChange: {"mode":{"mode":"forward"},"modeIndex":0,"tests":0}\n"error of callback"',
      ])
    }
  })

  it('log, type error: an error of a callback is logged also after another error has ended the run', async () => {
    const messages: string[] = []

    const testVariants = createTestVariants(async (_: { a: number }) => {})

    await expect(
      testVariants(
        { a: [1, 2] },
        {
          parallel: 2,
          log: createErrorLog(messages),
          onEnd: ({ args }) => {
            throw new Error(`error of variant ${args.a}`)
          },
        },
      ),
    ).rejects.toThrow('error of variant 1')

    expect(messages.map(o => o.split('\n')[1])).toEqual([
      '"error of variant 1"',
      '"error of variant 2"',
    ])
  })

  it('log, type error: if func throws at the error of a callback after an abort, the run rejects with the error of func, because nothing else shows it', async () => {
    const errorOfFunc = new Error('error of func')
    const abortController = new AbortControllerFast()
    const testVariants = createTestVariants((_: { a: number }) => {
      abortController.abort(new Error('reason of the abort'))
      throw new Error('error of the test')
    })

    await expect(
      testVariants(
        { a: [1] },
        {
          abortSignal: abortController.signal,
          onEnd: () => {
            throw new Error('error of onEnd')
          },
          log: {
            func: type => {
              if (type === 'error') {
                throw errorOfFunc
              }
            },
          },
        },
      ),
    ).rejects.toBe(errorOfFunc)
  })

  it('log, type error: an error of a dynamic template or of getSeed is logged with the args that are known by then', async () => {
    const testVariants = createTestVariants((_: { a: number; b: number }) => {})

    for (const parallel of [1, 2]) {
      const messages: string[] = []

      await expect(
        testVariants(
          {
            a: [1, 2],
            b: ({ a }) => {
              if (a === 2) {
                throw new Error('error of b')
              }
              return [3]
            },
          },
          { parallel, log: createErrorLog(messages) },
        ),
      ).rejects.toThrow('error of b')

      await expect(
        testVariants(
          { a: [1, 2], b: [3] },
          {
            parallel,
            log: createErrorLog(messages),
            getSeed: ({ seedIndex }) => {
              if (seedIndex === 1) {
                throw new Error('error of getSeed')
              }
            },
          },
        ),
      ).rejects.toThrow('error of getSeed')

      // Without a log, the error ends the run too
      await expect(
        testVariants(
          {
            a: () => {
              throw new Error('error of a')
            },
            b: [3],
          },
          { parallel, log: false },
        ),
      ).rejects.toThrow('error of a')

      expect(messages).toEqual([
        '[test-variants] error at the next variant: {"a":2}\n"error of b"',
        '[test-variants] error at the next variant: {"a":2,"b":3}\n"error of getSeed"',
      ])
    }
  })

  it('log.debug: a message after each error tells its effect on the run', async () => {
    async function getMessages(findBestError: boolean): Promise<string[]> {
      const messages: string[] = []

      const testVariants = createTestVariants(async (_: { a: number }) => {
        await Promise.resolve()
        throw new Error('error of the test')
      })
      await expect(
        testVariants(
          { a: [1, 2] },
          {
            // Both tests run at the same time. After the error of the first one, that of the second one changes nothing
            parallel: 2,
            findBestError,
            log: {
              debug: true,
              func: (type, message) => {
                if (type === 'debug') {
                  messages.push(message)
                }
              },
            },
          },
        ),
      ).rejects.toThrow('error of the test')
      return messages
    }

    expect(await getMessages(false)).toEqual([
      '[test-variants] error of the test 0, its effect on the run: runEnd',
      '[test-variants] error of the test 1, its effect on the run: none',
    ])
    expect(await getMessages(true)).toEqual([
      '[test-variants] error of the test 0, its effect on the run: bestError',
      '[test-variants] error of the test 1, its effect on the run: none',
    ])
  })

  // endregion

  // region abortSignal

  it('abortSignal: an abort ends the run with its reason, and aborts the signal of the running test at once', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    const calls: number[] = []
    let isAborted = false

    const testVariants = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        calls.push(a)
        if (a === 2) {
          abortController.abort(reason)
          isAborted = abortSignal.aborted
        }
        await Promise.resolve()
      },
    )

    await expect(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          abortSignal: abortController.signal,
        },
      ),
    ).rejects.toBe(reason)
    expect(calls).toEqual([1, 2])
    expect(isAborted).toBe(true)
  })

  it('abortSignal: a test that the abort interrupts is not reported as an error', async () => {
    async function getReports(parallel: number): Promise<string[]> {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const reports: string[] = []

      const testVariants = createTestVariants(
        async ({ a }: { a: number }, { abortSignal }) => {
          if (a === 2) {
            abortController.abort(reason)
          }
          await Promise.resolve()
          abortSignal.throwIfAborted()
        },
      )

      await expect(
        testVariants(
          { a: [1, 2, 3] },
          {
            log: {
              func: type => reports.push(type),
            },
            abortSignal: abortController.signal,
            onError: () => {
              reports.push('onError')
            },
            parallel,
          },
        ),
      ).rejects.toBe(reason)

      return reports
    }

    expect(await getReports(1)).toEqual(['start', 'modeChange'])
    expect(await getReports(2)).toEqual(['start', 'modeChange'])
  })

  it('abortSignal: a signal aborted before the run lets no test run, and the log stays empty', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    abortController.abort(reason)
    let calls = 0
    const messages: string[] = []

    const testVariants = createTestVariants(() => {
      calls++
    })

    await expect(
      testVariants(
        { a: [1, 2] },
        {
          log: { func: (_, message) => messages.push(message) },
          abortSignal: abortController.signal,
        },
      ),
    ).rejects.toBe(reason)
    expect(calls).toBe(0)
    expect(messages).toEqual([])
  })

  it('abortSignal: after an abort in the test of a saved variant, onStart is not called for the next one', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    const starts: number[] = []

    const testVariants = createTestVariants<{ a: number }>(
      () => {
        abortController.abort(reason)
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () =>
            Promise.resolve(
              [1, 2].map(a => ({ args: { a }, location: `${a}` })),
            ),
          save: args => Promise.resolve({ args, location: 'file' }),
        }),
      },
    )

    await expect(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          abortSignal: abortController.signal,
          saveErrorVariants: { dir: '' },
          onStart: ({ args }) => {
            starts.push(args.a)
          },
        },
      ),
    ).rejects.toBe(reason)
    expect(starts).toEqual([1])
  })

  it('abortSignal: the run picks no other variant after an abort during its wait for other events', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    const clockInternal = new ClockMock()
    let seeds = 0

    const testVariants = createTestVariants(() => {
      clockInternal.time.addValue(1)
      void waitMicrotasks().then(() => {
        abortController.abort(reason)
      })
    })

    await expect(
      testVariants(
        { a: [1, 2] },
        {
          log: false,
          yieldInterval: 1,
          getSeed: () => {
            seeds++
          },
          abortSignal: abortController.signal,
          clockInternal,
        },
      ),
    ).rejects.toBe(reason)
    expect(seeds).toBe(1)
  })

  it('abortSignal: the run leaves no subscription in the signal after its end', async () => {
    let subscriptions = 0
    const abortSignal: IAbortSignalFast = {
      aborted: false,
      reason: undefined,
      throwIfAborted: () => {},
      subscribe: () => {
        subscriptions++
        return () => {
          subscriptions--
        }
      },
    }

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) {
        throw new Error('error')
      }
    })

    await testVariants({ a: [1] }, { log: false, abortSignal })
    expect(subscriptions).toBe(0)

    await expect(
      testVariants({ a: [1, 2] }, { log: false, abortSignal }),
    ).rejects.toThrow('error')
    expect(subscriptions).toBe(0)
  })

  it('abortSignal: the signal of the tests aborts only after the end of the run, with an AbortError that says so', async () => {
    let abortSignal!: IAbortSignalFast
    const abortedInTests: boolean[] = []
    const testVariants = createTestVariants((_: { a: number }, options) => {
      abortSignal = options.abortSignal
      abortedInTests.push(abortSignal.aborted)
    })

    await testVariants({ a: [1, 2] }, { log: false })

    expect(abortedInTests).toEqual([false, false])
    expect(abortSignal.aborted).toBe(true)
    expect(abortSignal.reason).toBeInstanceOf(AbortError)
    expect((abortSignal.reason as AbortError).message).toBe(
      '[test-variants] the run has ended',
    )
  })

  it('abortSignal: the signal of the tests aborts with an error of a template function, of getSeed, or of onModeChange that ends the run', async () => {
    const error = new Error('error')
    let abortSignal!: IAbortSignalFast
    const testVariants = createTestVariants<{ a: number }>(
      (_, options) => {
        abortSignal = options.abortSignal
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () => Promise.resolve([{ args: { a: 1 }, location: 'file' }]),
          save: args => Promise.resolve({ args, location: 'file' }),
        }),
      },
    )

    /** Gives a function that returns the result at its first call, and throws the error at each later one */
    function failFromSecondCall<Result>(result: Result): () => Result {
      let isCalled = false
      return () => {
        if (isCalled) {
          throw error
        }
        isCalled = true
        return result
      }
    }

    async function check(run: Promise<unknown>): Promise<void> {
      await expect(run).rejects.toBe(error)
      expect(abortSignal.reason).toBe(error)
    }

    await check(
      testVariants({ a: [1, 2], b: failFromSecondCall([1]) }, { log: false }),
    )
    await check(
      testVariants(
        { a: [1, 2] },
        {
          log: false,
          getSeed: failFromSecondCall(0),
        },
      ),
    )
    await check(
      testVariants(
        { a: [1, 2] },
        {
          log: false,
          iterationModes: [
            { mode: 'forward', limitTests: 1 },
            { mode: 'forward' },
          ],
          onModeChange: failFromSecondCall(undefined),
        },
      ),
    )
    // The modes have not begun then, and the test of the saved variant has got the signal
    await check(
      testVariants(
        { a: [1, 2] },
        {
          log: false,
          saveErrorVariants: { dir: '' },
          onModeChange: () => {
            throw error
          },
        },
      ),
    )
  })

  it('abortSignal: what a test has left running can end after the last abort, before the run gives its result', async () => {
    let hasEnded = false

    async function endAfterAbort(): Promise<void> {
      for (let i = 0; i < 10; i++) {
        await Promise.resolve()
      }
      hasEnded = true
    }

    const testVariants = createTestVariants(
      (_: { a: number }, { abortSignal }) => {
        abortSignal.subscribe(() => {
          void endAfterAbort()
        })
      },
    )

    await testVariants({ a: [1] }, { log: false })
    expect(hasEnded).toBe(true)
  })

  it('abortSignal: the run saves the failed variant also when a subscriber throws at the abort', async () => {
    for (const parallel of [1, 2]) {
      const saved: unknown[] = []
      const messages: string[] = []

      const testVariants = createTestVariants<{ a: number }>(
        ({ a }, { abortSignal }) => {
          if (a === 2) {
            throw new Error('error of the test')
          }
          subscribeWithError(abortSignal)
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => Promise.resolve([]),
            save: async args => {
              await Promise.resolve()
              saved.push(args)
              return { args, location: 'file' }
            },
          }),
        },
      )

      await expect(
        testVariants(
          { a: [1, 2, 3] },
          {
            parallel,
            saveErrorVariants: { dir: '' },
            log: createErrorLog(messages),
          },
        ),
      ).rejects.toThrow('error of the test')
      expect(saved).toEqual([{ a: 2 }])
      expect(messages).toEqual([
        '[test-variants] error variant: {"a":2}\ntest index: 1\n"error of the test"',
        '[test-variants] error variant saved; file: file',
        '[test-variants] error in a subscriber of abortSignal: {"reason":"error of the test"}\n"error of the subscriber"',
      ])
    }
  })

  it('abortSignal: an error of a subscriber does not take the place of the best error, or of that of a saved variant', async () => {
    const testVariants = createTestVariants<{ a: number }>(
      ({ a }, { abortSignal }) => {
        if (a === 2) {
          throw new Error('error of the test')
        }
        subscribeWithError(abortSignal)
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () =>
            Promise.resolve(
              [1, 2].map(a => ({ args: { a }, location: `${a}` })),
            ),
          save: args => Promise.resolve({ args, location: 'file' }),
        }),
      },
    )

    function getMessagesExpected(
      abortReason: string,
      ...messagesOfFile: string[]
    ): string[] {
      return [
        '[test-variants] error variant: {"a":2}\ntest index: 1\n"error of the test"',
        ...messagesOfFile,
        `[test-variants] error in a subscriber of abortSignal: {"reason":"${abortReason}"}\n"error of the subscriber"`,
      ]
    }

    for (const { options, expected } of [
      {
        options: { findBestError: true },
        expected: getMessagesExpected('[test-variants] the run has ended'),
      },
      {
        options: { saveErrorVariants: { dir: '' } },
        expected: getMessagesExpected(
          'error of the test',
          '[test-variants] error variant is a saved one; file: 2',
        ),
      },
    ]) {
      const messages: string[] = []
      await expect(
        testVariants(
          { a: [1, 2, 3] },
          { ...options, log: createErrorLog(messages) },
        ),
      ).rejects.toThrow('error of the test')
      expect(messages).toEqual(expected)
    }

    const messages: string[] = []
    const { bestError } = await testVariants(
      { a: [1, 2, 3] },
      {
        findBestError: { dontThrowIfError: true },
        log: createErrorLog(messages),
      },
    )
    expect(bestError?.args).toEqual({ a: 2 })
    expect(messages).toEqual(
      getMessagesExpected('[test-variants] the run has ended'),
    )
  })

  it('abortSignal: a parallel run waits for its tests also when a subscriber throws at the abort', async () => {
    let running = 0

    const testVariants = createTestVariants<{ a: number }>(
      async ({ a }, { abortSignal }) => {
        running++
        subscribeWithError(abortSignal)
        await delay(a === 2 ? 1 : 10)
        running--
        if (a === 2) {
          throw new Error('error of the test')
        }
      },
    )

    await expect(
      testVariants(
        {
          a: [1, 2, 3],
          b: ({ a }) => {
            if (a === 3) {
              throw new Error('error of the template')
            }
            return [1]
          },
        },
        { log: false, parallel: 3 },
      ),
    ).rejects.toThrow('error of the template')
    expect(running).toBe(0)

    await expect(
      testVariants({ a: [1, 2, 3] }, { log: false, parallel: 3 }),
    ).rejects.toThrow('error of the test')
    expect(running).toBe(0)
  })

  it('abortSignal: an error of a subscriber does not reach the code that aborts the run, but it fails a run that would pass', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    let hasAborted = false

    const testVariants = createTestVariants(
      ({ a }: { a: number }, { abortSignal }) => {
        subscribeWithError(abortSignal)
        if (a === 2) {
          abortController.abort(reason)
          hasAborted = true
        }
      },
    )

    await expect(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          abortSignal: abortController.signal,
        },
      ),
    ).rejects.toBe(reason)
    expect(hasAborted).toBe(true)

    // Here, the signal aborts only at the end of the run
    await expect(testVariants({ a: [1] }, { log: false })).rejects.toThrow(
      'error of the subscriber',
    )
  })

  it('abortSignal: an error of a subscriber after a failed test comes as one of laterErrors, also at its timeout, and when the log fails too', async () => {
    const errorOfTest = new Error('error of the test')
    const errorOfSubscriber = new Error('error of the subscriber')
    const errorOfLog = new Error('error of the log')

    async function getLaterErrors(
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<readonly unknown[]> {
      const clockInternal = new ClockMock()
      const testVariants = createTestVariants(
        async (_: { a: number }, { abortSignal }) => {
          subscribeWithError(abortSignal)
          await delay(20, null, clockInternal)
          throw errorOfTest
        },
      )
      // With this clock, an error that leaves the callback of a timer comes out here, and the run is lost
      const { caughtError } = await runWithClock(clockInternal, () =>
        testVariants({ a: [1] }, { log: false, clockInternal, ...options }),
      )
      expect(caughtError).toBeInstanceOf(TestVariantsError)
      return (caughtError as TestVariantsError).laterErrors
    }

    expect(await getLaterErrors({})).toEqual([errorOfSubscriber])
    expect(await getLaterErrors({ findBestError: true })).toEqual([
      errorOfSubscriber,
    ])
    // The test throws its error only after the timeout
    expect(await getLaterErrors({ timeout: 10 })).toEqual([
      errorOfSubscriber,
      errorOfTest,
    ])
    expect(
      await getLaterErrors({
        timeout: 10,
        log: {
          func: type => {
            if (type === 'error') {
              throw errorOfLog
            }
          },
        },
      }),
      // The log fails at the message about the timeout, at that about the subscriber, and at that about the test
    ).toEqual([
      errorOfLog,
      ...[errorOfSubscriber, errorOfLog],
      ...[errorOfTest, errorOfLog],
    ])
  })

  // endregion

  // region Parallel execution

  it('parallel: up to this many tests run at the same time, all of them with true, and one by default', async () => {
    async function getMaxConcurrent(
      parallel: TestVariantsRunOptions['parallel'],
    ): Promise<number> {
      let maxConcurrent = 0
      let current = 0

      const testVariants = createTestVariants(async () => {
        current++
        maxConcurrent = Math.max(maxConcurrent, current)
        await Promise.resolve()
        current--
      })

      await testVariants({ a: [1, 2, 3, 4, 5, 6] }, { log: false, parallel })

      return maxConcurrent
    }

    for (const parallel of [undefined, null, false, 1, {}]) {
      expect(await getMaxConcurrent(parallel)).toBe(1)
    }
    for (const parallel of [true, Infinity, { count: true }]) {
      expect(await getMaxConcurrent(parallel)).toBe(6)
    }
    // A fraction means the integer below it, but at least one test has to run at a time
    for (const parallel of [2, 2.5, { count: 2 }]) {
      expect(await getMaxConcurrent(parallel)).toBe(2)
    }
    for (const parallel of [0, 0.5, 1.5]) {
      expect(await getMaxConcurrent(parallel)).toBe(1)
    }
  })

  it('parallel: after an error, the run waits for the end of the tests that still run', async () => {
    let running = 0

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      running++
      await delay(a === 1 ? 1 : 10)
      running--
      if (a === 1) {
        throw new Error('error at 1')
      }
    })

    await expect(
      testVariants({ a: [1, 2, 3] }, { log: false, parallel: true }),
    ).rejects.toThrow('error at 1')
    expect(running).toBe(0)
  })

  it('parallel: the run fills all free slots at once, also when each turn of a mode makes only one test', async () => {
    let maxConcurrent = 0
    let current = 0

    // The tests end in a microtask. So they run at the same time only if the run starts them without a break
    const testVariants = createTestVariants(async () => {
      current++
      maxConcurrent = Math.max(maxConcurrent, current)
      await Promise.resolve()
      current--
    })

    await testVariants(
      { a: [1, 2, 3, 4, 5, 6] },
      {
        log: false,
        parallel: 4,
        iterationModes: [
          { mode: 'forward', limitTests: 1 },
          { mode: 'backward', limitTests: 1 },
        ],
      },
    )

    expect(maxConcurrent).toBe(4)
  })

  it(
    'parallel: the tests of a parallel run can start parallel runs themselves',
    { timeout: 5000 },
    async () => {
      let calls = 0
      const testVariantsInner = createTestVariants(async () => {
        calls++
        await Promise.resolve()
      })
      const testVariants = createTestVariants(async () => {
        await testVariantsInner({ b: [1, 2, 3] }, { log: false, parallel: 2 })
      })

      await testVariants({ a: [1, 2, 3] }, { log: false, parallel: 2 })

      expect(calls).toBe(9)
    },
  )

  it('parallel: an error stops the run, and the tests that it interrupts are not reported as errors', async () => {
    const calls: number[] = []
    const reports: string[] = []

    const testVariants = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        calls.push(a)
        await Promise.resolve()
        if (a === 1) {
          throw new Error('error at 1')
        }
        // Without the abort, the test would wait forever
        await new Promise((_, reject) => {
          abortSignal.subscribe(reject)
        })
      },
    )

    await expect(
      testVariants(
        { a: [1, 2, 3, 4, 5, 6] },
        {
          log: {
            func: type => reports.push(type),
          },
          onError: ({ args }) => {
            reports.push(`onError ${args.a}`)
          },
          parallel: 2,
        },
      ),
    ).rejects.toThrow('error at 1')

    expect(calls).toEqual([1, 2])
    expect(reports).toEqual(['start', 'modeChange', 'error', 'onError 1'])
  })

  it('parallel: the first failure ends the run, and no other test starts while its callbacks wait', async () => {
    const calls: number[] = []
    const clock = new ClockMock()

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      calls.push(a)
      await delay(a * 10, null, clock)
      if (a > 1) {
        throw new Error(`error at ${a}`)
      }
    })

    const { caughtError } = await runWithClock(clock, () =>
      testVariants(
        { a: [1, 2, 3, 4, 5, 6] },
        {
          log: false,
          parallel: 3,
          clockInternal: clock,
          // The callback of the first failed test lasts longer than those of the next ones
          onEnd: ({ args }) => delay(args.a === 2 ? 100 : 1, null, clock),
        },
      ),
    )
    expect(getTestError(caughtError)).toEqual(new Error('error at 2'))
    // The variant 4 starts after the end of the first test, before any test has failed
    expect(calls).toEqual([1, 2, 3, 4])
  })

  it('parallel: no other test starts when a test ends in the same moment as the callback of a failed one', async () => {
    async function getCalls(microtasks: number): Promise<number[]> {
      const calls: number[] = []
      const clock = new ClockMock()
      // The second test and the callback of the first one end by the same timer. The clock runs each timer in a macrotask of its
      // own, so with two timers, no end could come between the microtasks of the other one
      const end = delay(20, null, clock)

      const testVariants = createTestVariants(async ({ a }: { a: number }) => {
        calls.push(a)
        if (a === 1) {
          await delay(10, null, clock)
          throw new Error('error')
        }
        await end
        for (let i = 0; i < microtasks; i++) {
          await Promise.resolve()
        }
      })

      await runWithClock(clock, () =>
        testVariants(
          { a: [1, 2, 3, 4] },
          {
            log: false,
            parallel: 2,
            clockInternal: clock,
            onError: () => end,
          },
        ),
      )
      return calls
    }

    // The end of the second test reaches the run at another microtask each time, before, after, and while the run handles the
    // end of the callback
    for (let microtasks = 0; microtasks < 30; microtasks++) {
      expect(await getCalls(microtasks)).toEqual([1, 2])
    }
  })

  it('parallel: a test that has failed before onModeChange throws ends the run, and the error of onModeChange is one of laterErrors', async () => {
    // The second mode begins while the first test runs. This test fails after 10 ms, and onModeChange throws after 20 ms, which
    // is while onEnd lasts, or after its end has aborted the run
    for (const onEndDuration of [20, 5]) {
      const clock = new ClockMock()
      const errorOfModeChange = new Error('error of onModeChange')

      const testVariants = createTestVariants(async () => {
        await delay(10, null, clock)
        throw new Error('error of the test')
      })

      const { caughtError } = await runWithClock(clock, () =>
        testVariants(
          { a: [1, 2] },
          {
            log: false,
            parallel: 2,
            clockInternal: clock,
            iterationModes: [
              { mode: 'forward', limitTests: 1 },
              { mode: 'forward' },
            ],
            onEnd: () => delay(onEndDuration, null, clock),
            onModeChange: async ({ modeIndex }) => {
              if (modeIndex === 1) {
                await delay(20, null, clock)
                throw errorOfModeChange
              }
            },
          },
        ),
      )
      expect(getTestError(caughtError)).toEqual(new Error('error of the test'))
      expect(caughtError).toMatchObject({ laterErrors: [errorOfModeChange] })
    }
  })

  it('parallel: when a template function throws, the run aborts the signals of its tests, and waits for their end', async () => {
    let running = 0

    const testVariants = createTestVariants(
      async (_: { a: number; b: number }, { abortSignal }) => {
        running++
        await new Promise(resolve => {
          abortSignal.subscribe(() => setTimeout(resolve, 5))
        })
        running--
      },
    )

    await expect(
      testVariants(
        {
          a: [1, 2, 3],
          b: ({ a }) => {
            if (a === 3) {
              throw new Error('error in template')
            }
            return [1]
          },
        },
        { log: false, parallel: 4 },
      ),
    ).rejects.toThrow('error in template')

    expect(running).toBe(0)
  })

  it('parallel, saveErrorVariants.useToFindBestError: after a saved variant that fails, the tests run together, or with sequentialOnError one at a time', async () => {
    async function getMaxConcurrent(
      isOnStartFailing: boolean,
      sequentialOnError: boolean,
    ): Promise<number> {
      let concurrent = 0
      let maxConcurrent = 0

      function failForSaved(a: number): void {
        if (a === 5) {
          throw new Error('error of the saved variant')
        }
      }

      const testVariants = createTestVariants<{ a: number }>(
        async ({ a }) => {
          failForSaved(a)
          concurrent++
          maxConcurrent = Math.max(maxConcurrent, concurrent)
          await delay(1)
          concurrent--
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => Promise.resolve([{ args: { a: 5 }, location: '5' }]),
            save: args => Promise.resolve({ args, location: 'file' }),
          }),
        },
      )

      await testVariants(
        { a: [1, 2, 3, 4, 5] },
        {
          log: false,
          parallel: { count: 4, sequentialOnError },
          findBestError: { dontThrowIfError: true },
          saveErrorVariants: { dir: '', useToFindBestError: true },
          onStart: isOnStartFailing ? ({ args }) => failForSaved(args.a) : null,
        },
      )
      return maxConcurrent
    }

    for (const isOnStartFailing of [false, true]) {
      expect(await getMaxConcurrent(isOnStartFailing, false)).toBe(4)
      expect(await getMaxConcurrent(isOnStartFailing, true)).toBe(1)
    }
  })

  it('parallel.sequentialOnError: does not lose the variants that run at the time of the first error', async () => {
    const testVariants = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        if (a === 1) {
          await delay(10)
          abortSignal.throwIfAborted()
        }
        throw new Error(`error at ${a}`)
      },
    )

    const result = await testVariants(
      { a: [1, 2] },
      {
        log: false,
        parallel: { count: 2, sequentialOnError: true },
        findBestError: { dontThrowIfError: true },
      },
    )

    expect(result.bestError?.args).toEqual({ a: 1 })
  })

  it('parallel.sequentialOnError: after the first error the variants run one at a time', async () => {
    let concurrent = 0
    const concurrentAtStart: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      concurrent++
      concurrentAtStart.push(concurrent)
      await delay(a === 6 ? 1 : 10)
      concurrent--
      if (a === 6) {
        throw new Error('error at 6')
      }
    })

    await testVariants(
      { a: [1, 2, 3, 4, 5, 6] },
      {
        log: false,
        parallel: { count: 3, sequentialOnError: true },
        iterationModes: [{ mode: 'backward' }],
        findBestError: { dontThrowIfError: true },
      },
    )

    // The variants 6, 5, and 4 run together, and then 6 fails
    expect(concurrentAtStart).toEqual([1, 2, 3, 1, 1, 1])
  })

  it('parallel.sequentialOnError: the variants run one at a time also after an error during a wait for other events', async () => {
    const clockInternal = new ClockMock()
    let concurrent = 0
    const concurrentAtStart: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      concurrent++
      concurrentAtStart.push(concurrent)
      clockInternal.time.addValue(1)
      if (a === 4) {
        // Ends while the run waits after the start of the second test
        await waitMicrotasks()
      } else {
        await delay(20)
      }
      concurrent--
      if (a === 4) {
        throw new Error('error at 4')
      }
    })

    await testVariants(
      { a: [1, 2, 3, 4] },
      {
        log: false,
        parallel: { count: 3, sequentialOnError: true },
        yieldInterval: 1,
        iterationModes: [{ mode: 'backward' }],
        findBestError: { dontThrowIfError: true },
        clockInternal,
      },
    )

    expect(concurrentAtStart).toEqual([1, 2, 1, 1])
  })

  // endregion

  // region Limits and iteration modes

  it('limitTests, cycles, and iterationModes: which variants each turn of a mode tests', async () => {
    expect(await getTurns(3, {})).toEqual(['forward 1 2 3'])
    expect(await getTurns(3, { limitTests: 2 })).toEqual(['forward 1 2'])
    expect(await getTurns(2, { cycles: 2 })).toEqual([
      'forward 1 2',
      'forward 1 2',
    ])

    expect(
      await getTurns(3, { iterationModes: [{ mode: 'backward' }] }),
    ).toEqual(['backward 3 2 1'])
    expect(
      await getTurns(2, { iterationModes: [{ mode: 'forward', cycles: 2 }] }),
    ).toEqual(['forward 1 2 1 2'])
    expect(
      await getTurns(2, {
        iterationModes: [{ mode: 'forward', attemptsPerVariant: 2 }],
      }),
    ).toEqual(['forward 1 1 2 2'])
    // Each turn goes on where the last turn of its mode ended
    expect(
      await getTurns(4, {
        iterationModes: [
          { mode: 'forward', limitTests: 3 },
          { mode: 'backward', limitTests: 1 },
        ],
      }),
    ).toEqual([
      ...['forward 1 2 3', 'backward 4'],
      ...['forward 4', 'backward 3'],
      ...['forward 1 2 3', 'backward 2'],
      ...['forward 4', 'backward 1'],
    ])
  })

  it('random mode: reaches limitTests when a dynamic template returns an empty array for most values', async () => {
    const calls: { a: number; b: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push({ a, b })
      },
    )

    await testVariants(
      {
        a: [1, 2, 3],
        b: ({ a }) => (a === 1 ? [10] : []),
      },
      {
        log: false,
        limitTests: 100,
        iterationModes: [{ mode: 'random' }],
      },
    )

    expect(calls).toHaveLength(100)
    expect(calls.filter(o => o.a !== 1 || o.b !== 10)).toEqual([])
  })

  /** Runs the variants a=1, a=2, etc. Gives for each turn of a mode the mode and the values of `a` that it tests */
  async function getTurns(
    variantsCount: number,
    options: TestVariantsRunOptions<{ a: number }>,
    failedVariant?: number,
  ): Promise<string[]> {
    const turns: string[] = []
    const testVariants = createTestVariants(({ a }: { a: number }) => {
      turns[turns.length - 1] += ` ${a}`
      if (a === failedVariant) {
        throw new Error('error')
      }
    })
    await testVariants(
      {
        a: Array.from({ length: variantsCount }, (_, i) => i + 1),
      },
      {
        log: false,
        onModeChange: ({ mode }) => {
          turns.push(mode.mode)
        },
        ...options,
      },
    )
    return turns
  }

  it('iterationModes: when no variant is left, the run ends, and no other mode begins', async () => {
    const options: TestVariantsRunOptions<{ a: number }> = {
      cycles: 3,
      iterationModes: [
        { mode: 'forward' },
        { mode: 'random', limitTests: 5 },
        { mode: 'backward' },
      ],
      findBestError: { dontThrowIfError: true },
    }
    // After an error of the first variant, there is no better one
    expect(await getTurns(3, options, 1)).toEqual(['forward 1'])
  })

  it('a run rejects if its templates give no variant, and no other mode begins', async () => {
    const testVariants = createTestVariants((_: { a: number; b: number }) => {})
    for (const mode of ['forward', 'backward', 'random'] as const) {
      for (const templates of [
        { a: [], b: [1] },
        { a: [1, 2], b: () => [] },
      ]) {
        const modes: number[] = []
        await expect(
          testVariants(templates, {
            log: false,
            iterationModes: [{ mode }, { mode: 'forward' }],
            onModeChange: ({ modeIndex }) => {
              modes.push(modeIndex)
            },
          }),
        ).rejects.toThrow(
          '[test-variants] the templates give no variant, so the run has made no test',
        )
        expect(modes).toEqual([0])
      }
    }
  })

  it('a run rejects if limitTime has passed before the first test of its modes', async () => {
    const clockInternal = new ClockMock()
    const testVariants = createTestVariants<{ a: number }>(
      () => {
        clockInternal.time.addValue(100)
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () => [{ args: { a: 1 }, location: 'file' }],
          save: args => ({ args, location: 'file' }),
        }),
      },
    )

    // The test of the saved variant takes 100 ms, and after it one test of the modes can begin within 101 ms
    const options = {
      log: false,
      clockInternal,
      saveErrorVariants: { dir: '' },
    }
    await expect(
      testVariants({ a: [1, 2] }, { ...options, limitTime: 100 }),
    ).rejects.toThrow(
      '[test-variants] limitTime (100ms) has passed before the first test of the modes',
    )
    await expect(
      testVariants({ a: [1, 2] }, { ...options, limitTime: 101 }),
    ).resolves.toEqual({ iterations: 1, bestError: null })
  })

  it('a run without a test of its modes passes if a 0 of its options keeps it from them, or if no variant is better than a failed saved one', async () => {
    const testVariants = createTestVariants<{ a: number }>(
      () => {
        throw new Error('error of the test')
      },
      {
        createSaveErrorVariantsStore: () => ({
          load: () => [{ args: { a: 1 }, location: 'file' }],
          save: args => ({ args, location: 'file' }),
        }),
      },
    )

    const optionsWithZero: TestVariantsRunOptions<{ a: number }>[] = [
      { limitTests: 0 },
      { limitTime: 0 },
      { cycles: 0 },
      { iterationModes: [{ mode: 'forward', limitTests: 0 }] },
      { iterationModes: [{ mode: 'backward', cycles: 0 }] },
      {
        iterationModes: [
          { mode: 'forward', attemptsPerVariant: 0 },
          { mode: 'random', limitTests: 0 },
        ],
      },
    ]
    for (const options of optionsWithZero) {
      for (const a of [[], [1, 2]]) {
        expect(await testVariants({ a }, { log: false, ...options })).toEqual({
          iterations: 0,
          bestError: null,
        })
      }
    }

    const { bestError } = await testVariants(
      { a: [1, 2] },
      {
        log: false,
        findBestError: { dontThrowIfError: true },
        saveErrorVariants: { dir: '', useToFindBestError: true },
      },
    )
    expect(bestError?.args).toEqual({ a: 1 })
  })

  it('iterationModes: a random mode with nearBestError and one without it in the same run', async () => {
    // Each random pick goes to the same variant, because Math.random always gives the same number
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const turns = await getTurns(
      9,
      {
        limitTests: 12,
        iterationModes: [
          { mode: 'random', limitTests: 3 },
          { mode: 'random', limitTests: 3, nearBestError: true },
        ],
        findBestError: { dontThrowIfError: true },
      },
      5,
    )
    expect(turns).toEqual([
      'random 5 3 3',
      // The variants near a=5, and then random ones again
      'random 1 3 4',
      'random 3 3 3',
      'random 3 3 3',
    ])
  })

  // endregion

  // region findBestError

  it('findBestError.dontThrowIfError: the result has the best error, its args, and the index of its test, or null', async () => {
    const error = new Error('error at 3')
    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 3) {
        throw error
      }
    })
    const options = { log: false, findBestError: { dontThrowIfError: true } }

    const { bestError } = await testVariants({ a: [1, 2, 3, 4] }, options)
    expect(getTestError(bestError)).toBe(error)
    expect(bestError).toMatchObject({ args: { a: 3 }, testIndex: 2 })

    const resultWithoutError = await testVariants({ a: [1, 2] }, options)
    expect(resultWithoutError.bestError).toBeNull()
  })

  it('findBestError: its options have no effect beside it, and those of the run none inside of it', async () => {
    const calls: string[] = []
    const run = createTestVariants(({ a, b }: { a: number; b: number }) => {
      calls.push(`${a}-${b}`)
      if (a === 2) {
        throw new Error('test error')
      }
    })
    // TypeScript reports such a mistake only in the call itself, not in a variable
    const options = {
      log: false,
      iterationModes: [{ mode: 'backward' as const }],
      findBestError: { dontThrowIfError: false, limitTests: 1, cycles: 0 },
      dontThrowIfError: true,
      limitArgOnError: true,
    }

    await expect(run({ a: [1, 2], b: [1, 2] }, options)).rejects.toThrow(
      'test error',
    )
    // With limitArgOnError, the error of a=2 b=1 would leave out a=1 b=2
    expect(calls).toEqual(['2-2', '2-1', '1-2', '1-1'])
  })

  it('findBestError: with true or an object, the run looks for the best error, and otherwise the first error ends it', async () => {
    async function getCalls(
      findBestError: TestVariantsRunOptions['findBestError'],
    ): Promise<number[]> {
      const calls: number[] = []
      const run = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (a >= 2) {
          throw new Error(`error at ${a}`)
        }
      })
      await expect(
        run(
          { a: [1, 2, 3] },
          {
            log: false,
            iterationModes: [{ mode: 'backward' }],
            findBestError,
          },
        ),
      ).rejects.toThrow(`error at ${findBestError ? 2 : 3}`)
      return calls
    }

    for (const findBestError of [true, {}]) {
      expect(await getCalls(findBestError)).toEqual([3, 2, 1])
    }
    for (const findBestError of [undefined, null, false]) {
      expect(await getCalls(findBestError)).toEqual([3])
    }
  })

  it('findBestError: an error leaves only the variants before it, also when a template function creates new objects at each call', async () => {
    class Item {
      readonly id: number
      constructor(id: number) {
        this.id = id
      }
    }

    async function getBestId(
      equals?: (x: Item, y: Item) => boolean,
    ): Promise<undefined | number> {
      const testVariants = createTestVariants(({ a }: { a: Item }) => {
        if (a.id > 1) {
          throw new Error('error')
        }
      })
      const { bestError } = await testVariants(
        {
          a: () => [new Item(1), new Item(2), new Item(3)],
        },
        {
          log: false,
          iterationModes: [{ mode: 'backward' }],
          findBestError: { dontThrowIfError: true },
          equals,
        },
      )
      return bestError?.args.a.id
    }

    // The run knows the variant of a failed test by the indexes of its values, so it needs no equals for it
    expect(await getBestId()).toBe(2)
    expect(await getBestId((x, y) => x.id === y.id)).toBe(2)
  })

  it('findBestError.limitArgOnError: a list of a template function is limited only if it is the same list as that of the failed variant', async () => {
    // Only the variant `failed` fails, such as 3-1 for a=3 b=1. The mode backward tests it before the variants that it leaves
    async function test(
      templateB: (args: { a: number }) => number[],
      failed: string,
      expected: string,
    ): Promise<void> {
      const calls: string[] = []
      const testVariants = createTestVariants(
        ({ a, b }: { a: number; b: number }) => {
          const variant = `${a}-${b}`
          calls.push(variant)
          if (variant === failed) {
            throw new Error('error')
          }
        },
      )
      await testVariants(
        { a: [1, 2, 3], b: templateB },
        {
          log: false,
          iterationModes: [{ mode: 'backward' }],
          findBestError: { limitArgOnError: true, dontThrowIfError: true },
        },
      )
      expect(calls.join(' ')).toBe(expected)
    }

    // The same values for each a, so the limit is that of an array
    await test(() => [0, 1, 2], '3-1', '3-2 3-1 3-0 2-1 2-0 1-1 1-0')
    // The other lists hold the failed value too
    await test(
      ({ a }) => (a === 3 ? [1, 2] : [0, 1, 2]),
      '3-1',
      '3-2 3-1 2-2 2-1 2-0 1-2 1-1 1-0',
    )
    // The other lists lack the failed value
    await test(
      ({ a }) => (a === 3 ? [9] : [0, 1, 2]),
      '3-9',
      '3-9 2-2 2-1 2-0 1-2 1-1 1-0',
    )
  })

  it('findBestError: finds the variants with undefined, -0, and NaN', async () => {
    async function test(errorValue: undefined | number) {
      const values = [0, errorValue, 1]
      for (const template of [values, () => values]) {
        const calls: unknown[] = []

        const testVariants = createTestVariants(
          ({ a }: { a: undefined | number }) => {
            calls.push(a)
            if (Object.is(a, errorValue)) {
              throw new Error('error')
            }
          },
        )

        const result = await testVariants(
          { a: template },
          {
            log: false,
            findBestError: { dontThrowIfError: true },
            iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
          },
        )

        expect(result.bestError!.args.a).toBe(errorValue)
        // The error limits the variants to those before it
        expect(calls).toEqual([0, errorValue, 0])
      }
    }

    await test(undefined)
    await test(-0)
    await test(NaN)
  })

  it('findBestError: the attempts that an excluded variant has left go to no other variant', async () => {
    async function test(
      options: TestVariantsRunOptions<{ a: number }>,
      failingTest: number,
      expected: number[],
    ) {
      const calls: number[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (calls.length === failingTest) {
          throw new Error('error')
        }
      })

      await testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          findBestError: { dontThrowIfError: true },
          ...options,
        },
      )

      expect(calls).toEqual(expected)
    }

    // 2 fails at its first attempt, so the second cycle ends before it
    await test(
      {
        iterationModes: [{ mode: 'forward', attemptsPerVariant: 2, cycles: 2 }],
      },
      3,
      [1, 1, 2, 1, 1],
    )
    // 1 fails at its first attempt, so no variant is left
    await test(
      {
        iterationModes: [
          { mode: 'backward', attemptsPerVariant: 2, cycles: 2 },
        ],
      },
      5,
      [3, 3, 2, 2, 1],
    )
    // The turn of the mode forward ends after the first attempt of 2, which then fails in the mode backward. So the cycle
    // of forward is over, and its second turn starts over with 1
    await test(
      {
        cycles: 2,
        iterationModes: [
          { mode: 'forward', attemptsPerVariant: 2, limitTests: 3 },
          { mode: 'backward', limitTests: 2 },
        ],
      },
      5,
      [...[1, 1, 2], ...[3, 2], ...[1, 1], ...[1], ...[1, 1], ...[1]],
    )
  })

  it('findBestError: after an error, the backward mode skips no smaller variant when a dynamic template returns an empty array', async () => {
    const calls: string[] = []

    const testVariants = createTestVariants(
      ({ a, b, c }: { a: number; b: number; c: number }) => {
        calls.push(`${a}-${b}-${c}`)
        if (a === 2 && b === 1) {
          throw new Error('error')
        }
      },
    )

    await testVariants(
      {
        a: [1, 2],
        b: [1, 2, 3],
        c: ({ a, b }) => (a === 1 && b === 3 ? [] : [1]),
      },
      {
        log: false,
        iterationModes: [{ mode: 'backward' }],
        findBestError: { dontThrowIfError: true },
      },
    )

    expect(calls).toEqual(['2-3-1', '2-2-1', '2-1-1', '1-2-1', '1-1-1'])
  })

  it('findBestError.limitArgOnError: a variant that it excludes gets no further attempts', async () => {
    for (const limitArgOnError of [true, () => true]) {
      const calls: string[] = []

      const testVariants = createTestVariants(
        ({ a, b }: { a: number; b: number }) => {
          calls.push(`${a}-${b}`)
          if (calls.length === 7) {
            throw new Error('error')
          }
        },
      )

      await testVariants(
        { a: [1, 2], b: [1, 2, 3] },
        {
          log: false,
          limitTests: 9,
          iterationModes: [
            { mode: 'forward', attemptsPerVariant: 2, limitTests: 5 },
            { mode: 'backward', limitTests: 2 },
          ],
          findBestError: { limitArgOnError, dontThrowIfError: true },
        },
      )

      expect(calls).toEqual([
        // The turn of the mode forward ends after the first attempt of 1-3
        ...['1-1', '1-1', '1-2', '1-2', '1-3'],
        // The error at 2-2 excludes 1-3, because its b is greater
        ...['2-3', '2-2'],
        ...['2-1', '2-1'],
      ])
    }
  })

  it('findBestError.limitArgOnError: an error also limits each arg by itself, or the args that a function chooses', async () => {
    async function getCalls(
      limitArgOnError?: boolean | LimitArgOnError,
    ): Promise<string[]> {
      const calls: string[] = []
      const testVariants = createTestVariants(
        ({ a, b }: { a: number; b: number }) => {
          calls.push(`${a}-${b}`)
          if (a === 2 && b === 2) {
            throw new Error('error')
          }
        },
      )

      await testVariants(
        { a: [1, 2], b: [1, 2, 3] },
        {
          log: false,
          iterationModes: [{ mode: 'backward' }],
          findBestError: { limitArgOnError, dontThrowIfError: true },
        },
      )
      return calls
    }

    function limitOnly(limitedArg: string): LimitArgOnError {
      return ({ name, values, maxValueIndex }) => {
        if (name === 'b') {
          expect({ values, maxValueIndex }).toEqual({
            values: [1, 2, 3],
            maxValueIndex: 1,
          })
        }
        return name === limitedArg
      }
    }

    // The error at 2-2 excludes 1-3, because its b is greater
    for (const limitArgOnError of [true, limitOnly('b')]) {
      expect(await getCalls(limitArgOnError)).toEqual([
        ...['2-3', '2-2', '2-1'],
        ...['1-2', '1-1'],
      ])
    }
    // The order of the variants alone does not exclude 1-3
    for (const limitArgOnError of [undefined, limitOnly('a')]) {
      expect(await getCalls(limitArgOnError)).toEqual([
        ...['2-3', '2-2', '2-1'],
        ...['1-3', '1-2', '1-1'],
      ])
    }
  })

  it('findBestError.limitArgOnError: in a parallel run, the best error does not depend on which test fails first', async () => {
    // Both tests begin before the first error. The error at 2-1 excludes 1-2, because its b is greater
    for (const failedFirst of ['1-2', '2-1']) {
      const clock = new ClockMock()
      const testVariants = createTestVariants(
        async ({ a, b }: { a: number; b: number }) => {
          const variant = `${a}-${b}`
          await delay(variant === failedFirst ? 10 : 20, null, clock)
          if (variant === '1-2' || variant === '2-1') {
            throw new Error(`error at ${variant}`)
          }
        },
      )

      const { caughtError } = await runWithClock(clock, () =>
        testVariants(
          { a: [1, 2], b: [1, 2] },
          {
            log: false,
            parallel: 4,
            clockInternal: clock,
            findBestError: { limitArgOnError: true },
          },
        ),
      )
      expect(getTestError(caughtError)).toEqual(new Error('error at 1-2'))
    }
  })

  it('findBestError: the failed variant takes no part in the next cycles', async () => {
    const turns = await getTurns(
      3,
      { cycles: 2, findBestError: { dontThrowIfError: true } },
      2,
    )
    expect(turns).toEqual(['forward 1 2', 'forward 1'])
  })

  // endregion

  // region getSeed

  it('getSeed: seeds are generated and passed to test', async () => {
    const receivedSeeds: number[] = []
    const seedIndexes: number[] = []

    const testVariants = createTestVariants(
      ({ seed }: { a: number; seed: number }) => {
        receivedSeeds.push(seed)
      },
    )

    await testVariants(
      { a: [1, 2, 3] },
      {
        log: false,
        getSeed: ({ seedIndex }) => {
          seedIndexes.push(seedIndex)
          return seedIndex * 100
        },
      },
    )

    // Seeds generated for each test
    expect(seedIndexes).toEqual([0, 1, 2])
    expect(receivedSeeds).toEqual([0, 100, 200])
  })

  it('getSeed: timeout, the callbacks, and the best error get the seed too', async () => {
    const seeds: unknown[] = []

    const result = await createTestVariants((_: { a: number }) => {
      throw new Error('error')
    })(
      { a: [1] },
      {
        log: false,
        getSeed: () => 'seed',
        timeout: ({ seed }) => {
          seeds.push(seed)
          return null
        },
        onStart: ({ args }) => {
          seeds.push(args.seed)
        },
        onEnd: ({ args }) => {
          seeds.push(args.seed)
        },
        onError: ({ args }) => {
          seeds.push(args.seed)
        },
        findBestError: { dontThrowIfError: true },
      },
    )
    seeds.push(result.bestError?.args.seed)

    expect(seeds).toEqual(['seed', 'seed', 'seed', 'seed', 'seed'])
  })

  it('getSeed: the types ask for it if the test declares a seed that is not optional, and its seeds have the type of that arg', () => {
    type OptionsCount<Args extends Obj> = Parameters<
      TestVariantsRun<Args>
    >['length']
    type WithNumbers = { getSeed: () => number }
    type WithTexts = { getSeed: () => string }

    type Required = TestVariantsRunOptions<{ a: number; seed: number }>
    expectTypeOf<WithNumbers>().toExtend<Required>()
    expectTypeOf<WithTexts>().not.toExtend<Required>()
    expectTypeOf<{ getSeed: null }>().not.toExtend<Required>()
    expectTypeOf<{ cycles: 1 }>().not.toExtend<Required>()
    expectTypeOf<OptionsCount<{ a: number; seed: number }>>().toEqualTypeOf<2>()

    type Optional = TestVariantsRunOptions<{ a: number; seed?: number }>
    expectTypeOf<WithNumbers>().toExtend<Optional>()
    expectTypeOf<WithTexts>().not.toExtend<Optional>()
    expectTypeOf<{ getSeed: null }>().toExtend<Optional>()
    expectTypeOf<{ cycles: 1 }>().toExtend<Optional>()
    expectTypeOf<OptionsCount<{ a: number; seed?: number }>>().toEqualTypeOf<
      1 | 2
    >()

    // Without a seed among the args, and also with args of any type, getSeed can give anything
    type Missing = TestVariantsRunOptions<{ a: number }>
    expectTypeOf<WithTexts>().toExtend<Missing>()
    expectTypeOf<{ cycles: 1 }>().toExtend<Missing>()
    expectTypeOf<OptionsCount<{ a: number }>>().toEqualTypeOf<1 | 2>()
    /* eslint-disable @typescript-eslint/no-explicit-any -- The args of a test without types are any */
    expectTypeOf<WithTexts>().toExtend<TestVariantsRunOptions<any>>()
    expectTypeOf<OptionsCount<any>>().toEqualTypeOf<1 | 2>()
    /* eslint-enable @typescript-eslint/no-explicit-any */
  })

  // endregion

  // region onStart, onEnd callbacks

  it('onStart, onEnd: called around each test with its args, index, and result or error', async () => {
    const error = new Error('error')

    async function checkEvents(
      test: (args: { a: number }) => void | Promise<void>,
      result: { iterationsSync: number; iterationsAsync: number },
    ): Promise<void> {
      const events: unknown[] = []

      const testError = await waitTestError(
        createTestVariants(test)(
          { a: [1, 2, 3] },
          {
            log: false,
            onStart: event => {
              events.push(['onStart', event])
            },
            onEnd: event => {
              events.push(['onEnd', event])
            },
          },
        ),
      )
      expect(testError).toBe(error)

      expect(events).toStrictEqual([
        ['onStart', { args: { a: 1 }, testIndex: 0 }],
        ['onEnd', { args: { a: 1 }, testIndex: 0, result }],
        ['onStart', { args: { a: 2 }, testIndex: 1 }],
        ['onEnd', { args: { a: 2 }, testIndex: 1, error }],
      ])
    }

    await checkEvents(
      ({ a }) => {
        if (a === 2) {
          throw error
        }
      },
      { iterationsSync: 1, iterationsAsync: 0 },
    )
    await checkEvents(
      ({ a }) => (a === 2 ? Promise.reject(error) : Promise.resolve()),
      { iterationsSync: 0, iterationsAsync: 1 },
    )
  })

  it('onEnd: an error of the callback ends the run, and the callback is called once per test', async () => {
    for (const testVariants of [
      createTestVariants((_: { a: number }) => {}),
      createTestVariants(async (_: { a: number }) => {}),
    ]) {
      const calls: number[] = []

      await expect(
        testVariants(
          { a: [1, 2] },
          {
            log: false,
            onEnd: ({ args }) => {
              calls.push(args.a)
              throw new Error('error of onEnd')
            },
          },
        ),
      ).rejects.toThrow('error of onEnd')
      expect(calls).toEqual([1])
    }
  })

  it('onEnd: called once, with TimeoutError, for a test that ends after its interruption', async () => {
    const errors: unknown[] = []
    const clockInternal = new ClockMock()
    let testEnded = false

    const testVariants = createTestVariants(async (_: { a: number }) => {
      await delay(150, null, clockInternal)
      testEnded = true
    })

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1] },
        {
          log: false,
          timeout: 10,
          clockInternal,
          onEnd: ({ error }) => {
            errors.push(error)
          },
        },
      ),
    )
    expect(getTestError(caughtError)).toBeInstanceOf(TimeoutError)
    expect(testEnded).toBe(false)

    await waitClockTimeMock(clockInternal.time)
    expect(testEnded).toBe(true)
    expect(errors).toEqual([expect.any(TimeoutError)])
  })

  // endregion

  // region onError callback

  it('onError: gets the error of the test, its args, and its index', async () => {
    const error = new Error('error at 3')
    const events: unknown[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 3) {
        throw error
      }
    })

    const testError = await waitTestError(
      testVariants(
        { a: [1, 2, 3, 4] },
        {
          log: false,
          onError: event => {
            events.push(event)
          },
        },
      ),
    )
    expect(testError).toBe(error)
    expect(events).toEqual([{ error, args: { a: 3 }, testIndex: 2 }])
  })

  it('onEnd, onError: the error is thrown also when the callback aborts the run', async () => {
    async function checkAbort(
      name: 'onEnd' | 'onError',
      isAsync: boolean,
      parallel: number,
    ): Promise<void> {
      const abortController = new AbortControllerFast()

      const testVariants = createTestVariants(() =>
        Promise.reject(new Error('error of test')),
      )

      function abort(): void {
        abortController.abort(new Error('aborted by user'))
      }

      await expect(
        testVariants(
          { a: [1, 2, 3] },
          {
            log: false,
            abortSignal: abortController.signal,
            parallel,
            [name]: isAsync ? () => delay(1).then(abort) : abort,
          },
        ),
      ).rejects.toThrow('error of test')
    }

    for (const name of ['onEnd', 'onError'] as const) {
      for (const isAsync of [false, true]) {
        for (const parallel of [1, 2]) {
          await checkAbort(name, isAsync, parallel)
        }
      }
    }
  })

  it('onStart: if the run is aborted in it, the test does not run, and onEnd gets the reason of the abort', async () => {
    const error = new Error('aborted by user')

    async function getEvents(
      isAsync: boolean,
      parallel: number,
    ): Promise<unknown[]> {
      const abortController = new AbortControllerFast()
      const events: unknown[] = []

      function abort(): void {
        abortController.abort(error)
      }

      const testVariants = createTestVariants((args: { a: number }) => {
        events.push(['test', args])
      })

      await expect(
        testVariants(
          { a: [1, 2, 3] },
          {
            log: false,
            abortSignal: abortController.signal,
            parallel,
            onStart: isAsync ? () => delay(1).then(abort) : abort,
            onEnd: event => {
              events.push(['onEnd', event])
            },
            onError: event => {
              events.push(['onError', event])
            },
          },
        ),
      ).rejects.toBe(error)
      return events
    }

    const first = ['onEnd', { args: { a: 1 }, testIndex: 0, error }]
    const second = ['onEnd', { args: { a: 2 }, testIndex: 1, error }]
    expect(await getEvents(false, 1)).toStrictEqual([first])
    expect(await getEvents(false, 2)).toStrictEqual([first])
    expect(await getEvents(true, 1)).toStrictEqual([first])
    expect(await getEvents(true, 2)).toStrictEqual([first, second])
  })

  it('onStart, onEnd, onError, onModeChange: an error that they throw after an abort of the run is logged, and the run rejects with the reason of the abort, or with the error of a test that has failed before', async () => {
    async function checkAbort(
      name: 'onStart' | 'onEnd' | 'onError' | 'onModeChange',
      isTestFailing: boolean,
      isAsync: boolean,
      parallel: number,
      findBestError: boolean,
    ): Promise<void> {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const errorOfTest = new Error('error of the test')
      const saved: unknown[] = []
      const messages: string[] = []

      function failAfterAbort(): void {
        abortController.abort(reason)
        throw new Error(`error of ${name}`)
      }

      const testVariants = createTestVariants<{ a: number }>(
        () => {
          if (isTestFailing) {
            throw errorOfTest
          }
        },
        {
          createSaveErrorVariantsStore: () => ({
            load: () => Promise.resolve([]),
            save: args => {
              saved.push(args)
              return Promise.resolve({ args, location: 'file' })
            },
          }),
        },
      )

      const caughtError: unknown = await testVariants(
        { a: [1] },
        {
          log: createErrorLog(messages),
          abortSignal: abortController.signal,
          parallel,
          findBestError,
          saveErrorVariants: { dir: '' },
          [name]: isAsync
            ? () => delay(1).then(failAfterAbort)
            : failAfterAbort,
        },
      ).catch((o: unknown) => o)
      if (isTestFailing && !findBestError) {
        expect(getTestError(caughtError)).toBe(errorOfTest)
      } else {
        // With findBestError, the error of the test does not end the run, so the abort does
        expect(caughtError).toBe(reason)
      }
      expect(saved).toEqual(isTestFailing ? [{ a: 1 }] : [])
      // For a test that fails, the messages about its error and about the file of its variant come before
      expect(messages).toHaveLength(isTestFailing ? 3 : 1)
      expect(messages[isTestFailing ? 2 : 0]).toMatch(
        new RegExp(`error in ${name}: .*\n"error of ${name}"$`, 'u'),
      )
    }

    for (const isAsync of [false, true]) {
      for (const parallel of [1, 2]) {
        for (const findBestError of [false, true]) {
          await checkAbort('onStart', false, isAsync, parallel, findBestError)
          await checkAbort('onEnd', false, isAsync, parallel, findBestError)
          await checkAbort('onEnd', true, isAsync, parallel, findBestError)
          await checkAbort('onError', true, isAsync, parallel, findBestError)
          await checkAbort(
            'onModeChange',
            false,
            isAsync,
            parallel,
            findBestError,
          )
        }
      }
    }
  })

  it('onStart, onEnd, onError: the run waits for the promises that they return', async () => {
    async function checkEvents(
      test: (args: { a: number }) => void | Promise<void>,
    ): Promise<void> {
      const events: string[] = []

      const testVariants = createTestVariants((args: { a: number }) => {
        events.push(`test ${args.a}`)
        return test(args)
      })

      await expect(
        testVariants(
          { a: [1, 2, 3] },
          {
            ...createAsyncCallbacks(events),
            log: {
              func: type => events.push(type),
            },
          },
        ),
      ).rejects.toThrow('error of test')

      expect(events).toEqual([
        'start',
        'modeChange',
        'onStart 1 starts',
        'onStart 1 ends',
        'test 1',
        'onEnd 1 starts',
        'onEnd 1 ends',
        'onStart 2 starts',
        'onStart 2 ends',
        'test 2',
        'error',
        'onEnd 2 starts',
        'onEnd 2 ends',
        'onError 2 starts',
        'onError 2 ends',
      ])
    }

    const error = new Error('error of test')
    await checkEvents(({ a }) => {
      if (a === 2) {
        throw error
      }
    })
    await checkEvents(({ a }) =>
      a === 2 ? Promise.reject(error) : Promise.resolve(),
    )
  })

  it('onStart, onEnd, onError: in the parallel mode, the run waits for the promises of every variant', async () => {
    const events: string[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      events.push(`test ${a}`)
      if (a === 2) {
        throw new Error('error of test')
      }
    })

    await expect(
      testVariants(
        { a: [1, 2] },
        {
          ...createAsyncCallbacks(events),
          log: false,
          parallel: 2,
        },
      ),
    ).rejects.toThrow('error of test')

    expect(events.filter(o => o.includes('1'))).toEqual([
      'onStart 1 starts',
      'onStart 1 ends',
      'test 1',
      'onEnd 1 starts',
      'onEnd 1 ends',
    ])
    expect(events.filter(o => o.includes('2'))).toEqual([
      'onStart 2 starts',
      'onStart 2 ends',
      'test 2',
      'onEnd 2 starts',
      'onEnd 2 ends',
      'onError 2 starts',
      'onError 2 ends',
    ])
  })

  it('onStart, onEnd: a rejection of the promise that they return for a test that does not fail itself ends the run with this error', async () => {
    async function checkRejection(
      name: 'onStart' | 'onEnd',
      parallel: number,
    ): Promise<number[]> {
      const calls: number[] = []
      const error = new Error(`error of ${name}`)

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
      })

      const testError = await waitTestError(
        testVariants(
          { a: [1, 2, 3] },
          {
            log: false,
            parallel,
            [name]: ({ args }: VariantEvent) =>
              args.a === 2 ? Promise.reject(error) : undefined,
          },
        ),
      )
      expect(testError).toBe(error)
      return calls
    }

    expect(await checkRejection('onStart', 1)).toEqual([1])
    expect(await checkRejection('onEnd', 1)).toEqual([1, 2])

    await checkRejection('onStart', 2)
    await checkRejection('onEnd', 2)
  })

  it('onStart, onEnd, onError: with findBestError, the search goes on after an error that they throw, which is the error of the variant only if its test has passed', async () => {
    async function checkError(
      name: 'onStart' | 'onEnd' | 'onError',
      isTestFailing: boolean,
      isAsync: boolean,
      parallel: number,
    ): Promise<void> {
      const calls: number[] = []
      const onErrorArgs: unknown[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (isTestFailing && a > 1) {
          throw new Error('error of test')
        }
      })

      const { bestError } = await testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          parallel,
          iterationModes: [{ mode: 'backward' }],
          findBestError: { dontThrowIfError: true },
          onError: ({ args }) => {
            onErrorArgs.push(args)
          },
          [name]: ({ args }: VariantEvent) => {
            if (args.a === 1) {
              return undefined
            }
            const error = new Error(`error of ${name} for ${args.a}`)
            if (isAsync) {
              return Promise.reject(error)
            }
            throw error
          },
        },
      )

      // The search goes on after each error, and the callback fails for the variants 3 and 2
      expect(calls).toEqual(name === 'onStart' ? [1] : [3, 2, 1])
      const errorOfCallback = new Error(`error of ${name} for 2`)
      expect(getTestError(bestError)).toEqual(
        isTestFailing ? new Error('error of test') : errorOfCallback,
      )
      expect(bestError).toMatchObject({
        args: { a: 2 },
        testIndex: 1,
        laterErrors: isTestFailing ? [errorOfCallback] : [],
      })
      // Called only for a test that has failed itself, also if onEnd throws after it
      expect(onErrorArgs).toEqual(
        isTestFailing && name === 'onEnd' ? [{ a: 3 }, { a: 2 }] : [],
      )
    }

    for (const isAsync of [false, true]) {
      for (const parallel of [1, 2]) {
        await checkError('onStart', false, isAsync, parallel)
        await checkError('onEnd', false, isAsync, parallel)
        await checkError('onEnd', true, isAsync, parallel)
        await checkError('onError', true, isAsync, parallel)
      }
    }
  })

  it('onStart, onEnd: the time of the promises that they return is no part of timeout', async () => {
    const calls: number[] = []
    const clockInternal = new ClockMock()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1, 2] },
        {
          log: false,
          timeout: 10,
          clockInternal,
          onStart: () => delay(30, null, clockInternal),
          onEnd: () => delay(30, null, clockInternal),
        },
      ),
    )
    expect(caughtError).toBeNull()
    expect(calls).toEqual([1, 2])
  })

  // endregion

  // region onModeChange callback

  it('onModeChange: gets the mode, its index, and the count of the tests before it', async () => {
    const events: unknown[] = []

    await createTestVariants(() => {})(
      { a: [1, 2] },
      {
        log: false,
        onModeChange: event => {
          events.push(event)
        },
        iterationModes: [{ mode: 'forward' }, { mode: 'backward', cycles: 1 }],
      },
    )

    expect(events).toEqual([
      { mode: { mode: 'forward' }, modeIndex: 0, tests: 0 },
      { mode: { mode: 'backward', cycles: 1 }, modeIndex: 1, tests: 2 },
    ])
  })

  it('onModeChange: not called after the last turn of the run', async () => {
    for (const parallel of [1, 2]) {
      const events: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        events.push(`test ${a}`)
      })

      await testVariants(
        { a: [1, 2] },
        {
          log: false,
          parallel,
          onModeChange: ({ mode }) => {
            events.push(mode.mode)
          },
          iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
        },
      )

      expect(events).toEqual([
        'forward',
        'test 1',
        'test 2',
        'backward',
        'test 2',
        'test 1',
      ])
    }
  })

  it('onModeChange: called before the template functions and getSeed give the first variant of the new mode', async () => {
    for (const parallel of [1, 2]) {
      for (const isAsync of [false, true]) {
        const events: string[] = []

        const testVariants = createTestVariants(({ a }: { a: number }) => {
          events.push(`test ${a}`)
        })

        await testVariants(
          {
            a: () => {
              events.push('template')
              return [1, 2]
            },
          },
          {
            log: false,
            parallel,
            limitTests: 2, // 1 + 1 = 2 tests total
            getSeed: () => {
              events.push('getSeed')
            },
            onModeChange: ({ mode }) => {
              if (!isAsync) {
                events.push(mode.mode)
                return undefined
              }
              return Promise.resolve().then(() => {
                events.push(mode.mode)
              })
            },
            iterationModes: [
              { mode: 'forward', limitTests: 1 },
              { mode: 'backward', limitTests: 1 },
            ],
          },
        )

        expect(events).toEqual([
          'forward',
          'template',
          'getSeed',
          'test 1',
          'backward',
          'template',
          'getSeed',
          'test 2',
        ])
      }
    }
  })

  it('onModeChange: the run waits for the promises that it returns', async () => {
    for (const parallel of [1, 2]) {
      const events: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        events.push(`test ${a}`)
      })

      await testVariants(
        { a: [1, 2] },
        {
          log: false,
          parallel,
          limitTests: 4, // 2 + 0 + 2 = 4 tests total
          onModeChange: async ({ mode, tests }) => {
            events.push(`${mode.mode} ${tests} starts`)
            await delay(1)
            events.push(`${mode.mode} ${tests} ends`)
          },
          iterationModes: [
            { mode: 'forward' },
            { mode: 'random', limitTests: 0 },
            { mode: 'backward' },
          ],
        },
      )

      expect(events).toEqual([
        'forward 0 starts',
        'forward 0 ends',
        'test 1',
        'test 2',
        'random 2 starts',
        'random 2 ends',
        'backward 2 starts',
        'backward 2 ends',
        'test 2',
        'test 1',
      ])
    }
  })

  it('onModeChange: a rejection of the promise that it returns ends the run, also with findBestError', async () => {
    for (const findBestError of [null, { dontThrowIfError: true }]) {
      for (const parallel of [1, 2]) {
        const calls: number[] = []

        const testVariants = createTestVariants(({ a }: { a: number }) => {
          calls.push(a)
        })

        await expect(
          testVariants(
            { a: [1, 2] },
            {
              log: false,
              parallel,
              findBestError,
              onModeChange: ({ modeIndex }) =>
                modeIndex === 1
                  ? Promise.reject(new Error('error of onModeChange'))
                  : undefined,
              iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
            },
          ),
        ).rejects.toThrow('error of onModeChange')
        expect(calls).toEqual([1, 2])
      }
    }
  })

  it('onModeChange: not called again after abortSignal aborts in it', async () => {
    for (const parallel of [1, 2]) {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const events: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        events.push(`test ${a}`)
      })

      await expect(
        testVariants(
          { a: [1, 2] },
          {
            log: false,
            abortSignal: abortController.signal,
            parallel,
            onModeChange: ({ mode }) => {
              events.push(mode.mode)
              abortController.abort(reason)
            },
            iterationModes: [
              { mode: 'forward', limitTests: 0 },
              { mode: 'backward' },
            ],
          },
        ),
      ).rejects.toBe(reason)

      expect(events).toEqual(['forward'])
    }
  })

  it('onModeChange: not called after a template function has aborted the run', async () => {
    for (const parallel of [1, 2]) {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const events: string[] = []

      const testVariants = createTestVariants(
        ({ a }: { a: number; b: number }) => {
          events.push(`test ${a}`)
        },
      )

      await expect(
        testVariants(
          {
            a: [1, 2],
            b: ({ a }) => {
              if (a === 1) {
                return [1]
              }
              // Now the search finds no variant, so the turn of the mode ends too
              abortController.abort(reason)
              return []
            },
          },
          {
            log: false,
            abortSignal: abortController.signal,
            parallel,
            onModeChange: ({ mode }) => {
              events.push(mode.mode)
            },
            iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
          },
        ),
      ).rejects.toBe(reason)

      expect(events).toEqual(['forward', 'test 1'])
    }
  })

  // endregion

  // region clock

  it('clock: the test gets the clock of the run, and clockReal by default', async () => {
    async function getClockOfTest(
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<IClock | undefined> {
      let clockOfTest: IClock | undefined
      const testVariants = createTestVariants((_: { a: number }, { clock }) => {
        clockOfTest = clock
      })
      await testVariants({ a: [1] }, { log: false, ...options })
      return clockOfTest
    }

    const clock = new ClockMock()
    expect(await getClockOfTest({ clock })).toBe(clock)
    // With a timeout, the library creates the options of the test in another place
    expect(await getClockOfTest({ clock, timeout: 1000 })).toBe(clock)
    expect(await getClockOfTest({})).toBe(clockReal)
    expect(await getClockOfTest({ clock: null })).toBe(clockReal)
  })

  it('limitTime: a jump of the system date does not end the run', async () => {
    // Both mean clockReal, whose time such a jump does not change
    for (const clockInternal of [undefined, null]) {
      expect(
        await runWithDateJumps({ limitTime: 60 * 1000, clockInternal }),
      ).toEqual([1, 2, 3])
    }
  })

  it('limitTime: no test starts when the limit is reached while the run waits for other events', async () => {
    const clockInternal = new ClockMock()
    let tests = 0

    const testVariants = createTestVariants((_: { a: number }) => {
      tests++
      clockInternal.time.addValue(1)
      // Another run can work for this long while this one waits
      void waitMicrotasks().then(() => {
        clockInternal.time.addValue(100)
      })
    })
    await testVariants(
      { a: [1, 2] },
      {
        log: false,
        yieldInterval: 1,
        limitTime: 100,
        clockInternal,
      },
    )

    expect(tests).toBe(1)
  })

  it('timeout: a jump of the system date does not interrupt a test', async () => {
    expect(await runWithDateJumps({ timeout: 60 * 1000 })).toEqual([1, 2, 3])
  })

  // endregion

  // region timeout

  it('timeout: a test can take exactly this time, and fails with TimeoutError if it takes longer', async () => {
    for (const isAsync of [false, true]) {
      const clockInternal = new ClockMock()
      const calls: number[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        const duration = a === 2 ? 11 : 10
        if (isAsync) {
          return delay(duration, null, clockInternal)
        }
        clockInternal.time.addValue(duration)
        return undefined
      })

      const { caughtError } = await runWithClock(clockInternal, () =>
        testVariants(
          { a: [1, 2, 3] },
          {
            log: false,
            timeout: 10,
            clockInternal,
          },
        ),
      )
      expect(getTestError(caughtError)).toBeInstanceOf(TimeoutError)
      expect(calls).toEqual([1, 2])
    }
  })

  it('timeout: a function gets the args, and gives each variant its own timeout', async () => {
    const clockInternal = new ClockMock()
    const calls: number[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clockInternal.time.addValue(20)
    })

    const testError = await waitTestError(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          timeout: ({ a }) => (a === 2 ? 10 : 20),
          clockInternal,
        },
      ),
    )
    expect(testError).toBeInstanceOf(TimeoutError)
    expect(calls).toEqual([1, 2])
  })

  it('timeout: async test that blocks the thread longer than timeout before its first await throws TimeoutError', async () => {
    const testVariants = createTestVariants(async () => {
      blockThread(20)
      await delay(10)
      throw new Error('error after timeout')
    })

    const testError = await waitTestError(
      testVariants(
        { a: [1] },
        {
          log: false,
          timeout: 10,
        },
      ),
    )
    expect(testError).toBeInstanceOf(TimeoutError)

    // The test rejects now, vitest fails when nothing handles this rejection
    await delay(30)
  })

  it('timeout: interrupts a variant that runs after a variant that blocked the thread', async () => {
    let completed = false

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      if (a === 2) {
        blockThread(20)
      }
      await delay(500)
      if (a === 1) {
        completed = true
      }
    })

    const result = await testVariants(
      { a: [1, 2] },
      {
        log: false,
        timeout: 10,
        // With findBestError, only the variants before the failed one run after it
        iterationModes: [{ mode: 'backward' }],
        findBestError: { dontThrowIfError: true },
      },
    )

    expect(completed).toBe(false)
    expect(result.bestError?.args).toEqual({ a: 1 })
    expect(getTestError(result.bestError)).toBeInstanceOf(TimeoutError)
  })

  it('timeout: async test that ends by itself after timeout throws TimeoutError', async () => {
    const testVariantsWait = createTestVariants(() => delay(50))
    const testVariantsBlock = createTestVariants(() => {
      blockThread(20)
      return Promise.resolve()
    })

    expect(
      await waitTestError(
        testVariantsWait({ a: [1] }, { log: false, timeout: 10 }),
      ),
    ).toBeInstanceOf(TimeoutError)
    expect(
      await waitTestError(
        testVariantsBlock({ a: [1] }, { log: false, timeout: 10 }),
      ),
    ).toBeInstanceOf(TimeoutError)
  })

  it('timeout: an error that the test throws after it comes as one of laterErrors, but not the reason of the abort, and after an abort of the run, it is not logged', async () => {
    const errorOfTest = new Error('error of the test')
    const errorOfOnEnd = new Error('error of onEnd')
    const reason = new Error('reason of the abort')

    // The test ends 4 ms after its timeout
    async function run(
      getError: (abortSignal: IAbortSignalFast) => unknown,
      isRunAborted?: boolean,
    ) {
      const clockInternal = new ClockMock()
      const abortController = new AbortControllerFast()
      const messages: string[] = []
      const testVariants = createTestVariants(
        async (_: { a: number }, { abortSignal }) => {
          if (isRunAborted) {
            abortController.abort(reason)
          }
          await delay(15, null, clockInternal)
          throw getError(abortSignal)
        },
      )
      const { caughtError } = await runWithClock(clockInternal, () =>
        testVariants(
          { a: [1] },
          {
            log: createErrorLog(messages),
            timeout: 10,
            clockInternal,
            abortSignal: abortController.signal,
            onEnd: () => {
              throw errorOfOnEnd
            },
          },
        ),
      )
      return { caughtError, messages }
    }

    const messageOfTimeout =
      '[test-variants] error variant: {"a":1}\ntest index: 0\n"[test-variants] test timeout 10ms exceeded"'
    const messageOfOnEnd =
      '[test-variants] error in onEnd: {"args":{"a":1},"testIndex":0,"error":"[test-variants] test timeout 10ms exceeded"}\n"error of onEnd"'

    const failed = await run(() => errorOfTest)
    expect(getTestError(failed.caughtError)).toBeInstanceOf(TimeoutError)
    expect(failed.caughtError).toMatchObject({
      laterErrors: [errorOfTest, errorOfOnEnd],
    })
    expect(failed.messages).toEqual([
      messageOfTimeout,
      '[test-variants] error in the test after its timeout: {"args":{"a":1},"testIndex":0}\n"error of the test"',
      messageOfOnEnd,
    ])

    const stopped = await run(o => o.reason)
    expect(stopped.caughtError).toMatchObject({ laterErrors: [errorOfOnEnd] })
    expect(stopped.messages).toEqual([messageOfTimeout, messageOfOnEnd])

    const aborted = await run(() => errorOfTest, true)
    expect(aborted.caughtError).toBe(reason)
    expect(aborted.messages).toEqual([messageOfOnEnd])
  })

  it('timeout: the run waits for the end of an interrupted test before onEnd, but no longer than the timeout once more', async () => {
    // The test of a=2 goes on for this time after the abort of its signal, and with null it never ends
    async function getEvents(timeAfterAbort: number | null): Promise<string[]> {
      const clockInternal = new ClockMock()
      const { events, addEvent } = createTimedEvents(clockInternal)

      const testVariants = createTestVariants(
        async ({ a }: { a: number }, { abortSignal }) => {
          addEvent(`test ${a}`)
          if (a === 2) {
            await new Promise<void>(resolve => {
              abortSignal.subscribe(() => {
                resolve()
              })
            })
            addEvent('abort')
            await (timeAfterAbort == null
              ? new Promise(() => {})
              : delay(timeAfterAbort, null, clockInternal))
            addEvent('end')
          }
        },
      )
      const { caughtError } = await runWithClock(clockInternal, () =>
        testVariants(
          { a: [1, 2] },
          {
            log: createErrorEventLog(addEvent),
            timeout: 10,
            clockInternal,
            iterationModes: [{ mode: 'backward' }],
            findBestError: true,
            onEnd: ({ args }) => {
              addEvent(`onEnd ${args.a}`)
            },
            onError: ({ args }) => {
              addEvent(`onError ${args.a}`)
            },
          },
        ),
      )
      expect(getTestError(caughtError)).toBeInstanceOf(TimeoutError)
      return events
    }

    // The timer of a timeout has 1 ms more
    expect(await getEvents(0)).toEqual([
      ...['0 test 2', '11 error', '11 abort', '11 end'],
      ...['11 onEnd 2', '11 onError 2', '11 test 1', '11 onEnd 1'],
    ])
    expect(await getEvents(5)).toEqual([
      ...['0 test 2', '11 error', '11 abort', '16 end'],
      ...['16 onEnd 2', '16 onError 2', '16 test 1', '16 onEnd 1'],
    ])
    expect(await getEvents(null)).toEqual([
      ...['0 test 2', '11 error', '11 abort'],
      ...['21 onEnd 2', '21 onError 2', '21 test 1', '21 onEnd 1'],
    ])
  })

  it('timeout: a parallel run starts no other test while it waits for the end of an interrupted one', async () => {
    const clockInternal = new ClockMock()
    const { events, addEvent } = createTimedEvents(clockInternal)
    // The test of a=3 exceeds its timeout, and that of a=2 ends while the run waits
    const durations: Record<number, number> = { 1: 1, 2: 13, 3: 16 }

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      addEvent(`test ${a}`)
      await delay(durations[a], null, clockInternal)
      addEvent(`end ${a}`)
    })
    await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1, 2, 3] },
        {
          log: createErrorEventLog(addEvent),
          parallel: 2,
          timeout: ({ a }) => (a === 3 ? 10 : null),
          clockInternal,
          iterationModes: [{ mode: 'backward' }],
          findBestError: true,
        },
      ),
    )
    expect(events).toEqual([
      ...['0 test 3', '0 test 2', '11 error', '13 end 2', '16 end 3'],
      ...['16 test 1', '17 end 1'],
    ])
  })

  it('timeout: after an abort of the run, onEnd waits for the end of an interrupted test too', async () => {
    const clockInternal = new ClockMock()
    const { events, addEvent } = createTimedEvents(clockInternal)
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')

    // The test goes on, although its signal aborts at 5 ms
    const testVariants = createTestVariants(async (_: { a: number }) => {
      await delay(5, null, clockInternal)
      abortController.abort(reason)
      await delay(10, null, clockInternal)
      addEvent('end')
    })
    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants(
        { a: [1, 2] },
        {
          log: createErrorEventLog(addEvent),
          timeout: 10,
          clockInternal,
          abortSignal: abortController.signal,
          onEnd: ({ error }) => {
            expect(error).toBeInstanceOf(TimeoutError)
            addEvent('onEnd')
          },
        },
      ),
    )
    expect(caughtError).toBe(reason)
    expect(events).toEqual(['15 end', '15 onEnd'])
  })

  it('timeout: null, undefined, and 0 mean no timeout, also from function form', async () => {
    const run = createTestVariants((_: { a: number }) => delay(10))

    for (const timeout of [null, undefined, 0]) {
      expect(await run({ a: [1] }, { log: false, timeout })).toMatchObject({
        iterations: 1,
      })
      expect(
        await run({ a: [1] }, { log: false, timeout: () => timeout }),
      ).toMatchObject({
        iterations: 1,
      })
    }
  })

  it('timeout: an error of its function counts as an error of the test', async () => {
    const messages: string[] = []
    const events: unknown[] = []
    const errorOfTimeout = new Error('error of timeout')

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      events.push(['test', a])
    })

    const testError = await waitTestError(
      testVariants(
        { a: [1, 2] },
        {
          log: createErrorLog(messages),
          timeout: ({ a }) => {
            if (a === 2) {
              throw errorOfTimeout
            }
            return null
          },
          onEnd: ({ args, error }) => {
            events.push(['onEnd', args.a, error])
          },
          onError: ({ args, error }) => {
            events.push(['onError', args.a, error])
          },
        },
      ),
    )
    expect(testError).toBe(errorOfTimeout)

    expect(events).toEqual([
      ['test', 1],
      ['onEnd', 1, undefined],
      ['onEnd', 2, errorOfTimeout],
      ['onError', 2, errorOfTimeout],
    ])
    expect(messages).toEqual([
      '[test-variants] error variant: {"a":2}\ntest index: 1\n"error of timeout"',
    ])
  })

  // endregion

  // region Debug mode

  it('debug mode: a pause on an error repeats the variant up to 5 times, then the first error is thrown', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) {
        clock.time.isStalled = true
        throw new Error(`error in call ${calls.length}`)
      }
    })

    await expect(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          clockInternal: clock,
        },
      ),
    ).rejects.toThrow('error in call 2')

    expect(calls).toEqual([1, 2, 2, 2, 2, 2, 2])
  })

  it('debug mode: the error is thrown also when a repeat of the variant passes', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clock.time.isStalled = calls.length === 2
      if (calls.length === 2) {
        throw new Error('error in call 2')
      }
    })

    await expect(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          clockInternal: clock,
        },
      ),
    ).rejects.toThrow('error in call 2')

    expect(calls).toEqual([1, 2, 2])
  })

  it('debug mode: findBestError returns the error whose variant passes when it repeats', async () => {
    let calls = 0
    const clock = new ClockStalled()

    const testVariants = createTestVariants((_: { a: number }) => {
      calls++
      clock.time.isStalled = calls === 2
      return calls === 2
        ? Promise.reject(new Error('error in call 2'))
        : Promise.resolve()
    })

    const result = await testVariants(
      { a: [1, 2, 3] },
      {
        log: false,
        clockInternal: clock,
        findBestError: { dontThrowIfError: true },
      },
    )

    expect(getTestError(result.bestError)).toEqual(new Error('error in call 2'))
    expect(result.bestError).toMatchObject({
      args: { a: 2 },
      testIndex: 1,
      laterErrors: [],
    })
  })

  it('dontPauseDebuggerOnError: the run never repeats the variant', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) {
        clock.time.isStalled = true
        throw new Error('error')
      }
    })

    await expect(
      testVariants(
        { a: [1, 2, 3] },
        {
          log: false,
          clockInternal: clock,
          dontPauseDebuggerOnError: true,
        },
      ),
    ).rejects.toThrow('error')

    expect(calls).toEqual([1, 2])
  })

  it('debug mode: repeats are logged exclusively with log.debug', async () => {
    async function getLogTypes(debug: boolean): Promise<TestVariantsLogType[]> {
      const logTypes: TestVariantsLogType[] = []
      const clock = new ClockStalled()

      const testVariants = createTestVariants(() => {
        clock.time.isStalled = true
        throw new Error('error')
      })

      await expect(
        testVariants(
          { a: [1] },
          {
            log: {
              debug,
              func: type => logTypes.push(type),
            },
            clockInternal: clock,
          },
        ),
      ).rejects.toThrow('error')

      return logTypes
    }

    expect(await getLogTypes(false)).toEqual(['start', 'modeChange', 'error'])
    expect(await getLogTypes(true)).toEqual([
      'start',
      'modeChange',
      'error',
      // The effect of the error on the run, and then the five repeats
      'debug',
      ...['debug', 'debug', 'debug', 'debug', 'debug'],
    ])
  })

  it('debug mode: with parallel, no other variant starts while the failed one repeats', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()
    let endVariant2!: () => void

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) {
        await new Promise<void>(resolve => {
          endVariant2 = resolve
        })
        return
      }
      if (calls.length === 4) {
        // Variant 2 frees its slot during the second repeat of variant 1
        endVariant2()
      }
      await delay(1)
      clock.time.isStalled = true
      throw new Error('error')
    })

    await expect(
      testVariants(
        { a: [1, 2, 3, 4] },
        {
          log: false,
          clockInternal: clock,
          parallel: 2,
        },
      ),
    ).rejects.toThrow('error')

    expect(calls).toEqual([1, 2, 1, 1, 1, 1, 1])
  })

  it('debug mode: after the repeats the other variants run in parallel again', async () => {
    let failures = 0
    let concurrent = 0
    let concurrentMax = 0
    const clock = new ClockStalled()

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      clock.time.isStalled = false
      if (a === 6) {
        await delay(1)
        failures++
        clock.time.isStalled = true
        throw new Error('error')
      }

      const isAfterRepeats = failures === 6
      if (isAfterRepeats) {
        concurrent++
        concurrentMax = Math.max(concurrentMax, concurrent)
      }
      await delay(5)
      if (isAfterRepeats) {
        concurrent--
      }
    })

    await testVariants(
      { a: [1, 2, 3, 4, 5, 6] },
      {
        log: false,
        clockInternal: clock,
        parallel: 2,
        iterationModes: [{ mode: 'backward' }],
        findBestError: { dontThrowIfError: true },
      },
    )

    expect(concurrentMax).toBe(2)
  })

  it('debug mode: abortSignal ends the repeats, and the error is thrown', async () => {
    const abortController = new AbortControllerFast()
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clock.time.isStalled = true
      if (calls.length === 3) {
        abortController.abort(new Error('aborted by user'))
      }
      throw new Error('error')
    })

    await expect(
      testVariants(
        { a: [1, 2] },
        {
          log: false,
          abortSignal: abortController.signal,
          clockInternal: clock,
        },
      ),
    ).rejects.toThrow('error')

    expect(calls).toEqual([1, 1, 1])
  })

  it('debug mode: no repeat starts if a callback aborts the run after the error', async () => {
    const abortController = new AbortControllerFast()
    const clock = new ClockStalled()
    const starts: number[] = []

    const testVariants = createTestVariants((_: { a: number }) => {
      clock.time.isStalled = true
      throw new Error('error')
    })

    await expect(
      testVariants(
        { a: [1] },
        {
          log: false,
          abortSignal: abortController.signal,
          clockInternal: clock,
          onStart: ({ testIndex }) => {
            starts.push(testIndex)
          },
          onError: () => {
            abortController.abort()
          },
        },
      ),
    ).rejects.toThrow('error')

    expect(starts).toEqual([0])
  })

  it('debug mode: each repeat is a test with an index of its own, and only onStart and onEnd are called for it', async () => {
    const events: string[] = []
    const clock = new ClockStalled()
    let failures = 0

    const testVariants = createTestVariants((_: { a: number }) => {
      failures++
      // The user stays in the debugger after the first two failures
      clock.time.isStalled = failures <= 2
      throw new Error('error of the test')
    })

    await expect(
      testVariants(
        { a: [1] },
        {
          log: {
            debug: true,
            func: (type, message) => {
              events.push(type === 'debug' ? message : type)
            },
          },
          clockInternal: clock,
          onStart: ({ testIndex }) => {
            events.push(`onStart ${testIndex}`)
          },
          onEnd: ({ testIndex }) => {
            events.push(`onEnd ${testIndex}`)
          },
          onError: ({ testIndex }) => {
            events.push(`onError ${testIndex}`)
          },
        },
      ),
    ).rejects.toThrow('error of the test')

    expect(events).toEqual([
      'start',
      'modeChange',
      'onStart 0',
      'error',
      '[test-variants] error of the test 0, its effect on the run: runEnd',
      'onEnd 0',
      'onError 0',
      '[test-variants] debug iteration: 0',
      'onStart 1',
      'onEnd 1',
      '[test-variants] debug iteration: 1',
      'onStart 2',
      'onEnd 2',
    ])
  })

  it('debug mode: an error of a callback in a repeat is only logged', async () => {
    const messages: string[] = []
    const clock = new ClockStalled()
    let failures = 0

    const testVariants = createTestVariants((_: { a: number }) => {
      failures++
      // The user stays in the debugger after the first two failures
      clock.time.isStalled = failures <= 2
      throw new Error('error of the test')
    })

    const variantError: unknown = await testVariants(
      { a: [1] },
      {
        log: createErrorLog(messages),
        clockInternal: clock,
        onEnd: ({ testIndex }) => {
          if (testIndex > 0) {
            throw new Error(`error of onEnd ${testIndex}`)
          }
        },
      },
    ).catch((o: unknown) => o)

    expect(getTestError(variantError)).toEqual(new Error('error of the test'))
    expect(variantError).toMatchObject({ laterErrors: [] })
    expect(messages).toEqual([
      '[test-variants] error variant: {"a":1}\ntest index: 0\n"error of the test"',
      '[test-variants] error in onEnd: {"args":{"a":1},"testIndex":1,"error":"error of the test"}\n"error of onEnd 1"',
      '[test-variants] error in onEnd: {"args":{"a":1},"testIndex":2,"error":"error of the test"}\n"error of onEnd 2"',
    ])
  })

  it('debug mode: an error of func in the message about a repeat ends the repeats, and is one of laterErrors', async () => {
    const error = new Error('error of func')
    const errorOfTest = new Error('error of the test')
    const clock = new ClockStalled()
    let calls = 0
    const testVariants = createTestVariants((_: { a: number }) => {
      calls++
      // The user stays at each `debugger` statement
      clock.time.isStalled = true
      throw errorOfTest
    })

    const variantError: unknown = await testVariants(
      { a: [1] },
      {
        log: {
          debug: true,
          func: (_type, message) => {
            if (message.includes('debug iteration')) {
              throw error
            }
          },
        },
        clockInternal: clock,
      },
    ).catch((o: unknown) => o)
    expect(getTestError(variantError)).toBe(errorOfTest)
    expect(variantError).toMatchObject({ laterErrors: [error] })
    expect((variantError as TestVariantsError).message).toContain(
      '\n[test-variants] error in the repeats for the debugger: error of func',
    )
    expect(calls).toBe(1)
  })

  it('debug mode: a repeat has no timeout, so the user can stay at a breakpoint for any time', async () => {
    for (const isAsync of [false, true]) {
      const error = new Error('error of the test')
      const errorsOfEnds: unknown[] = []
      const clock = new ClockStalled()

      const testVariants = createTestVariants(
        (_: { a: number }, { abortSignal }) => {
          function run(): void {
            if (errorsOfEnds.length === 0) {
              // The user stays at the `debugger` statement after this failure
              clock.time.isStalled = true
              throw error
            }
            // In the repeat, the user stays at a breakpoint for longer than the timeout
            clock.time.addValue(1000)
            expect(abortSignal.aborted).toBe(false)
          }
          if (isAsync) {
            return Promise.resolve().then(run)
          }
          run()
          return undefined
        },
      )
      const testError = await waitTestError(
        testVariants(
          { a: [1] },
          {
            log: false,
            timeout: 10,
            clockInternal: clock,
            onStart: () => {
              clock.time.isStalled = false
            },
            onEnd: event => {
              errorsOfEnds.push(event.error)
            },
          },
        ),
      )
      expect(testError).toBe(error)
      expect(errorsOfEnds).toEqual([error, undefined])
    }
  })

  it('debug mode: a repeat calls the function timeout too, because its error can be that of the variant', async () => {
    const error = new Error('error of timeout')
    const clock = new ClockStalled()
    let calls = 0

    const testVariants = createTestVariants((_: { a: number }) => {})
    const testError = await waitTestError(
      testVariants(
        { a: [1] },
        {
          log: false,
          clockInternal: clock,
          timeout: () => {
            calls++
            // The user stays in the debugger after the first failure
            clock.time.isStalled = calls === 1
            throw error
          },
        },
      ),
    )
    expect(testError).toBe(error)
    expect(calls).toBe(2)
  })

  // endregion
})

/**
 * Checks that the value is a TestVariantsError, with which a run rejects for a failed test and which it gives as bestError,
 * and gives the error of the test, which is its cause
 */
function getTestError(variantError: unknown): unknown {
  if (!(variantError instanceof TestVariantsError)) {
    throw new Error(
      `[test][getTestError] variantError (${String(variantError)}) should be a TestVariantsError`,
    )
  }
  return variantError.cause
}

/** Waits for a run that has to reject with a TestVariantsError, and gives the error of the test, which is its cause */
async function waitTestError(run: Promise<unknown>): Promise<unknown> {
  return getTestError(await run.catch((o: unknown) => o))
}

/** Creates a list of events. Each one begins with the milliseconds that the clock has moved until it came */
function createTimedEvents(clock: ClockMock) {
  const timeStart = clock.time.value()
  const events: string[] = []

  function addEvent(text: string): void {
    events.push(`${clock.time.value() - timeStart} ${text}`)
  }

  return { events, addEvent }
}

/** Creates log options that add the event `error` for each message about an error */
function createErrorEventLog(
  addEvent: (text: string) => void,
): TestVariantsLogOptions {
  return {
    func: type => {
      if (type === 'error') {
        addEvent('error')
      }
    },
  }
}

/** Leaves a subscriber that throws, such as one that closes a connection which is closed already */
function subscribeWithError(abortSignal: IAbortSignalFast): void {
  abortSignal.subscribe(() => {
    throw new Error('error of the subscriber')
  })
}

/** Holds the thread for the given milliseconds, as a long synchronous calculation does */
function blockThread(time: number): void {
  const dateStart = Date.now()
  while (Date.now() - dateStart < time) {
    // The loop only waits
  }
}

/** Runs three variants, and returns those that ran. The system date jumps one hour forward during each of them */
async function runWithDateJumps(
  options: TestVariantsRunOptions<{ a: number }>,
): Promise<number[]> {
  const calls: number[] = []
  const dateNow = vi.spyOn(Date, 'now')
  const testVariants = createTestVariants(({ a }: { a: number }) => {
    calls.push(a)
    dateNow.mockReturnValue(Date.now() + 60 * 60 * 1000)
  })
  await testVariants({ a: [1, 2, 3] }, { log: false, ...options })
  return calls
}

type VariantEvent = { args: { a: number } }

/** Creates callbacks that add an event when they are called, and one when the promise that they return ends */
function createAsyncCallbacks(events: string[]) {
  async function addEvents(name: string, event: VariantEvent): Promise<void> {
    events.push(`${name} ${event.args.a} starts`)
    await delay(1)
    events.push(`${name} ${event.args.a} ends`)
  }

  return {
    onStart: (event: VariantEvent) => addEvents('onStart', event),
    onEnd: (event: VariantEvent) => addEvents('onEnd', event),
    onError: (event: VariantEvent) => addEvents('onError', event),
  }
}
