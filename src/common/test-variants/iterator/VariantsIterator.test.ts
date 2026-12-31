import {
  ClockMock,
  clockReal,
  deepEqualJsonLike,
  Random,
  randomFloat,
  randomItem,
} from '@flemist/simple-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModeConfig, ModeType, SequentialModeConfig } from '../types'
import type { TestVariantsTemplates } from './types'
import {
  VariantsIterator,
  type VariantsIteratorOptions,
} from './VariantsIterator'

type Args = { a: number }
type Options = Partial<Omit<VariantsIteratorOptions<Args>, 'templates'>>

function createIterator(
  variantsCount: number,
  options: Options,
): VariantsIterator<Args> {
  const a = Array.from({ length: variantsCount }, (_, i) => i + 1)
  return new VariantsIterator<Args>({
    templates: { a },
    clockInternal: clockReal,
    ...options,
  })
}

/**
 * Takes all tests of the iterator. Gives for each turn the first letter of its mode and the value of `a` in each of its
 * tests, such as `f12 b2` for a turn of the mode forward with a=1 and a=2, and a turn of the mode backward with a=2
 */
function getTurns(
  iterator: VariantsIterator<Args>,
  onTest?: (args: Args) => void,
): string {
  const TESTS_MAX = 100
  const turns: string[] = []
  let tests = 0
  do {
    let turn = iterator.mode.mode[0]
    let args = iterator.next()
    while (args) {
      tests++
      if (tests > TESTS_MAX) {
        throw new Error(`The iterator does not end: ${turns.join(' ')} ${turn}`)
      }
      turn += String(args.a)
      onTest?.(args)
      args = iterator.next()
    }
    turns.push(turn)
  } while (iterator.nextMode() && turns.length < TESTS_MAX)
  return turns.join(' ')
}

/** Gives the items in each order that they can have */
function getOrders<Item>(items: readonly Item[]): Item[][] {
  return items.length === 0
    ? [[]]
    : items.flatMap((item, i) =>
        getOrders(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]),
      )
}

describe('VariantsIterator', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('base', () => {
    function test(
      variantsCount: number,
      options: Options,
      expected: string,
    ): void {
      const iterator = createIterator(variantsCount, options)
      expect(getTurns(iterator)).toBe(expected)
      expect(iterator.next()).toBeNull()
      expect(iterator.nextMode()).toBe(false)
    }

    test(0, {}, 'f')
    test(1, {}, 'f1')
    test(3, {}, 'f123')
    test(2, { iterationModes: null }, 'f12')
    test(2, { iterationModes: [] }, 'f12')
    test(2, { iterationModes: [{ mode: 'forward' }] }, 'f12')
    test(2, { iterationModes: [{ mode: 'backward' }] }, 'b21')
    test(1, { iterationModes: [{ mode: 'random' }], limitTests: 3 }, 'r111')

    test(2, { cycles: 0 }, 'f')
    test(2, { cycles: 2 }, 'f12 f12')
    test(2, { limitTests: 0 }, 'f')
    test(2, { limitTests: 1 }, 'f1')
    test(2, { limitTests: 2 }, 'f12')
    test(2, { limitTests: 3 }, 'f12')
    test(2, { cycles: 2, limitTests: 3 }, 'f12 f1')

    test(
      2,
      {
        cycles: null,
        limitTests: null,
        limitTime: null,
        getSeed: null,
      },
      'f12',
    )
    test(2, { cycles: -1 }, 'f')
    test(2, { limitTests: -1 }, 'f')
  })

  it('cycles, attemptsPerVariant, and limitTests of a mode', () => {
    function test(
      modeOptions: SequentialModeConfig,
      expected: string,
      cycles?: number,
    ): void {
      const iterationModes = [{ mode: 'forward' as const, ...modeOptions }]
      const iterator = createIterator(2, { iterationModes, cycles })
      expect(getTurns(iterator)).toBe(expected)
    }

    test({ cycles: 0 }, 'f')
    test({ cycles: 1 }, 'f12')
    test({ cycles: 2 }, 'f1212')
    test({ cycles: 2 }, 'f1212 f1212', 2)
    test({ attemptsPerVariant: 0 }, 'f')
    test({ attemptsPerVariant: 1 }, 'f12')
    test({ attemptsPerVariant: 2 }, 'f1122')

    test({ limitTests: 0 }, 'f')
    test({ limitTests: 1 }, 'f1 f2')
    // The last test of the cycle completes it, whether it reaches the limit of the turn or not
    test({ limitTests: 2 }, 'f12')
    test({ limitTests: 3 }, 'f12')
    test({ limitTests: 1 }, 'f1 f2 f1 f2', 2)
    test({ limitTests: 2 }, 'f12 f12', 2)
    test({ limitTests: 3 }, 'f12 f12', 2)

    test({ cycles: 2, limitTests: 3 }, 'f121 f2')
    test({ cycles: 2, limitTests: 4 }, 'f1212')
    test({ attemptsPerVariant: 2, limitTests: 1 }, 'f1 f1 f2 f2')
    test({ attemptsPerVariant: 2, limitTests: 3 }, 'f112 f2')

    test(
      {
        cycles: null,
        attemptsPerVariant: null,
        limitTests: null,
        limitTime: null,
      },
      'f12',
    )
    test({ cycles: -1 }, 'f')
    test({ attemptsPerVariant: -1 }, 'f')
    test({ limitTests: -1 }, 'f')
  })

  it('several modes take turns until each mode forward and backward has made its cycles', () => {
    function test(
      variantsCount: number,
      iterationModes: ModeConfig[],
      expected: string,
      options?: Options,
    ): void {
      const iterator = createIterator(variantsCount, {
        iterationModes,
        ...options,
      })
      expect(getTurns(iterator)).toBe(expected)
    }

    const forward: ModeConfig = { mode: 'forward' }
    const backward: ModeConfig = { mode: 'backward' }
    const random: ModeConfig = { mode: 'random', limitTests: 2 }

    test(2, [forward, backward], 'f12 b21')
    test(2, [forward, backward], 'f12 b21 f12 b21', { cycles: 2 })
    test(2, [forward, backward], 'f12 b2', { limitTests: 3 })
    test(
      4,
      [
        { mode: 'forward', limitTests: 3 },
        { mode: 'backward', limitTests: 1 },
      ],
      'f123 b4 f4 b3 f123 b2 f4 b1',
    )

    // A random mode beside them does not count
    test(1, [forward, random], 'f1 r11')
    test(1, [random, forward], 'r11 f1')
    test(1, [forward, random], 'f1 r11 f1 r11', { cycles: 2 })
    // Random modes alone go on until a limit of the run
    test(1, [random, random], 'r11 r11 r1', { limitTests: 5, cycles: 0 })

    // A mode that can make no test does not count either
    test(2, [{ mode: 'forward', limitTests: 0 }, backward], 'f b21')
    test(2, [backward, { mode: 'forward', cycles: 0 }], 'b21 f')
    test(2, [{ mode: 'forward', attemptsPerVariant: 0 }, backward], 'f b21')
    test(1, [{ mode: 'random', limitTests: 0 }, forward], 'r f1')
    test(1, [{ mode: 'random', limitTests: 0 }], 'r')
    test(1, [{ mode: 'forward', limitTests: 0 }, random], 'f')

    // Without a variant, no other mode begins
    test(0, [forward, backward, random], 'f', { cycles: 2 })
    test(0, [{ mode: 'random', limitTests: 0 }, forward], 'r')
  })

  it('limitTime: the time of the run begins at its creation, and the time of a turn with its first test', () => {
    // 10 ms pass before the first test, and each test takes 10 ms
    function test(options: Options, expected: string): void {
      const clockInternal = new ClockMock()
      const iterator = createIterator(4, { ...options, clockInternal })
      clockInternal.time.addValue(10)
      const turns = getTurns(iterator, () => {
        clockInternal.time.addValue(10)
      })
      expect(turns).toBe(expected)
    }

    test({ limitTime: 0 }, 'f')
    test({ limitTime: 10 }, 'f')
    test({ limitTime: 11 }, 'f1')
    test({ limitTime: 30 }, 'f12')
    test({ limitTime: 31 }, 'f123')

    function testMode(limitTime: number, expected: string): void {
      test({ iterationModes: [{ mode: 'forward', limitTime }] }, expected)
    }

    testMode(0, 'f1 f2 f3 f4')
    testMode(10, 'f1 f2 f3 f4')
    testMode(11, 'f12 f34')
    testMode(20, 'f12 f34')
    testMode(21, 'f123 f4')
  })

  it('addError: leaves only better variants, and completes each cycle that has none of them left', () => {
    // Each test of the failed variant fails. If a mode is given, it fails only in the turns of this mode
    function test(
      variantsCount: number,
      options: Options,
      failedVariant: number,
      expected: string,
      failedMode?: ModeType,
    ): void {
      const iterator = createIterator(variantsCount, options)
      const turns = getTurns(iterator, args => {
        if (
          args.a === failedVariant &&
          (!failedMode || iterator.mode.mode === failedMode)
        ) {
          const indexes = [...iterator.indexes]
          iterator.addError(indexes)
        }
      })
      expect(turns).toBe(expected)
    }

    test(3, { cycles: 2 }, 1, 'f1')
    test(3, { cycles: 2 }, 2, 'f12 f1')
    test(3, { cycles: 2 }, 3, 'f123 f12')
    test(3, { cycles: 2, includeErrorVariant: true }, 1, 'f1 f1')
    test(3, { cycles: 2, includeErrorVariant: true }, 2, 'f12 f12')
    test(3, { iterationModes: [{ mode: 'backward' }] }, 2, 'b321')
    // The failed variant gets no further attempts
    test(
      3,
      { iterationModes: [{ mode: 'forward', attemptsPerVariant: 2 }] },
      2,
      'f112',
    )

    function testModes(
      iterationModes: ModeConfig[],
      failedVariant: number,
      expected: string,
    ): void {
      test(4, { iterationModes }, failedVariant, expected, 'backward')
    }

    // The error leaves forward without a variant after its turn, so the round completes its cycle
    testModes(
      [{ mode: 'forward', limitTests: 2 }, { mode: 'backward' }],
      3,
      'f12 b4321',
    )
    testModes(
      [
        { mode: 'forward', limitTests: 1 },
        { mode: 'backward', limitTests: 1 },
      ],
      3,
      'f1 b4 f2 b3 f1 b2 f2 b1',
    )
    // The error does so before its turn, so its cycle is over there, and it makes no test
    testModes(
      [
        { mode: 'backward', limitTests: 1 },
        { mode: 'forward', limitTests: 2 },
      ],
      3,
      'b4 f12 b3 f b2 f12 b1 f12',
    )
    // No variant is left for any mode
    testModes(
      [{ mode: 'forward', limitTests: 2 }, { mode: 'backward' }],
      1,
      'f12 b4321',
    )
  })

  it('throwIfNoTests: throws if the modes have made no test, unless a 0 turns them off, or an error has left no variant', () => {
    function test(
      variantsCount: number,
      options: Options,
      expectedError: string | null,
    ): void {
      const clockInternal = new ClockMock()
      const iterator = createIterator(variantsCount, {
        clockInternal,
        ...options,
      })
      clockInternal.time.addValue(10)
      getTurns(iterator)

      function throwIfNoTests(): void {
        iterator.throwIfNoTests()
      }

      if (expectedError == null) {
        throwIfNoTests()
      } else {
        expect(throwIfNoTests).toThrow(expectedError)
      }
    }

    const NO_VARIANT =
      '[test-variants] the templates give no variant, so the run has made no test'
    test(1, {}, null)
    test(0, {}, NO_VARIANT)
    test(0, { iterationModes: [{ mode: 'random' }] }, NO_VARIANT)
    test(1, { limitTime: 10 }, '[test-variants] limitTime (10ms) has passed')
    test(1, { limitTime: 11 }, null)

    test(0, { limitTests: 0 }, null)
    test(0, { limitTime: 0 }, null)
    test(0, { cycles: 0 }, null)
    test(0, { iterationModes: [{ mode: 'forward', cycles: 0 }] }, null)
    // One of the two modes is on, so it should have made a test
    test(
      0,
      {
        iterationModes: [
          { mode: 'forward', limitTests: 0 },
          { mode: 'backward' },
        ],
      },
      NO_VARIANT,
    )

    // The error of a saved variant, whose test does not count here
    const iterator = createIterator(1, {})
    iterator.addError([0])
    expect(getTurns(iterator)).toBe('f')
    iterator.throwIfNoTests()
  })

  it('addError: returns whether the error is the best one', () => {
    const iterator = createIterator(3, {})

    function test(a: number, isBest: boolean): void {
      expect(iterator.addError([a - 1])).toBe(isBest)
    }

    test(3, true)
    // The same variant again, and later a variant after the best one. Their tests can have begun before the best error
    test(3, false)
    test(2, true)
    test(3, false)
    test(2, false)
    test(1, true)
    expect(iterator.next()).toBeNull()
    expect(iterator.nextMode()).toBe(false)
  })

  it('addError with limitArgOnError: the best error is that of the variant that comes first, in whatever order the errors come', () => {
    type TwoArgs = { a: number; b: number }

    // Adds the errors of these variants, such as 1-2 for a=1 b=2, in each order. `expectedNext` are the variants that come
    // after the last error
    function test(
      templateB: TestVariantsTemplates<TwoArgs>['b'],
      errors: readonly string[],
      expectedBest: string,
      expectedNext: string,
    ): void {
      for (const order of getOrders(errors)) {
        const iterator = new VariantsIterator<TwoArgs>({
          templates: { a: [1, 2, 3], b: templateB },
          limitArgOnError: true,
          clockInternal: clockReal,
        })
        // Before the first error, because findByArgs finds only the variants before it
        const variants = order.map(o => {
          const [a, b] = o.split('-').map(Number)
          return iterator.findByArgs({ a, b })!
        })
        let best = ''
        for (const { args, indexes } of variants) {
          if (iterator.addError(indexes)) {
            best = `${args.a}-${args.b}`
          }
        }
        expect(best, order.join(' ')).toBe(expectedBest)

        const next: string[] = []
        let args = iterator.next()
        while (args) {
          next.push(`${args.a}-${args.b}`)
          args = iterator.next()
        }
        expect(next.join(' '), order.join(' ')).toBe(expectedNext)
      }
    }

    // The error of 3-1 excludes 2-3, because its b is greater
    test([1, 2, 3], ['3-1', '2-3'], '2-3', '1-1 1-2 1-3 2-1 2-2')
    // The error of 3-1 excludes 1-2, but not 2-5, whose b has another list, and 2-5 does not exclude 1-2
    test(
      ({ a }) => (a === 2 ? [5] : [1, 2]),
      ['3-1', '1-2', '2-5'],
      '1-2',
      '1-1',
    )
  })

  it('addError: a first error is not lost when a template function no longer gives the values of its test', () => {
    let values = [1, 2]
    const iterator = new VariantsIterator<Args>({
      templates: { a: () => values },
      clockInternal: clockReal,
    })
    iterator.next()
    const indexes = [...iterator.indexes]
    values = []

    expect(iterator.addError(indexes)).toBe(true)
    // A second error of this kind does not take its place
    expect(iterator.addError(indexes)).toBe(false)
  })

  it('addError: an error limits nothing when a template function gives fewer values than for its test', () => {
    type Item = { id: number }
    let items: Item[] = [{ id: 1 }, { id: 2 }]
    const iterator = new VariantsIterator<{ a: number; b: Item }>({
      // A new array at each call, because the limit does not compare a list with itself
      templates: { a: [1, 2], b: () => [...items] },
      cycles: 2,
      limitArgOnError: true,
      // Throws for undefined, so it should get only values of the lists
      equals: (x: Item, y: Item) => x.id === y.id,
      clockInternal: clockReal,
    })
    iterator.next()
    iterator.next()
    iterator.next()
    expect(iterator.next()).toEqual({ a: 2, b: { id: 2 } })
    const indexes = [...iterator.indexes]
    items = [{ id: 1 }]

    expect(iterator.addError(indexes)).toBe(true)
    // The second cycle has all variants that the function gives now
    expect(iterator.next()).toBeNull()
    expect(iterator.nextMode()).toBe(true)
    expect(iterator.next()).toEqual({ a: 1, b: { id: 1 } })
    expect(iterator.next()).toEqual({ a: 2, b: { id: 1 } })
  })

  it('nearBestError: one mode random can have it, and another one in the same run can lack it', () => {
    // Without the option, each random move goes to the same value, because Math.random always gives the same number
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const iterator = createIterator(9, {
      iterationModes: [
        { mode: 'random', limitTests: 3 },
        { mode: 'random', limitTests: 3, nearBestError: true },
      ],
      limitTests: 12,
    })
    const turns = getTurns(iterator, args => {
      if (args.a === 5) {
        const indexes = [...iterator.indexes]
        iterator.addError(indexes)
      }
    })
    // Near a=5 are a=1, a=3, and a=4
    expect(turns).toBe('r533 r134 r333 r333')
  })

  it('nearBestError: from the first error to the best one, it takes at least ten times fewer tests', () => {
    const RUNS = 100
    const VALUES = [0, 1, 2, 3, 4, 5, 6, 7]
    const templates = { a: VALUES, b: VALUES, c: VALUES, d: VALUES }

    function countTests(rnd: Random, nearBestError: boolean): number {
      const best = {
        a: randomItem(rnd, VALUES),
        b: randomItem(rnd, VALUES),
        c: randomItem(rnd, VALUES),
        d: randomItem(rnd, VALUES),
      }
      const iterator = new VariantsIterator<typeof best>({
        templates,
        iterationModes: [{ mode: 'random', nearBestError }],
        clockInternal: clockReal,
      })
      let tests = 0
      // A variant fails if none of its values is below that of `best`, so the last variant always fails. In these
      // templates, each value is its own index
      let args = { a: 7, b: 7, c: 7, d: 7 }
      let indexes: readonly number[] = [7, 7, 7, 7]
      while (!deepEqualJsonLike(args, best)) {
        if (
          args.a >= best.a &&
          args.b >= best.b &&
          args.c >= best.c &&
          args.d >= best.d
        ) {
          iterator.addError(indexes)
        }
        args = iterator.next()!
        indexes = [...iterator.indexes]
        tests++
      }
      return tests
    }

    function sumTests(nearBestError: boolean): number {
      let sum = 0
      for (let seed = 0; seed < RUNS; seed++) {
        const rnd = new Random(seed)
        vi.spyOn(Math, 'random').mockImplementation(() =>
          randomFloat(rnd, 0, 1),
        )
        sum += countTests(rnd, nearBestError)
      }
      return sum
    }

    expect(sumTests(true) * 10).toBeLessThan(sumTests(false))
  })

  it('getSeed: gets the count of the tests before, and each test has its own args with its seed', () => {
    function getTests(options: Options): Args[] {
      const tests: Args[] = []
      getTurns(createIterator(2, options), args => {
        tests.push(args)
      })
      return tests
    }

    expect(getTests({})).toStrictEqual([{ a: 1 }, { a: 2 }])
    expect(
      getTests({ cycles: 2, getSeed: ({ tests }) => tests * 10 }),
    ).toStrictEqual([
      { a: 1, seed: 0 },
      { a: 2, seed: 10 },
      { a: 1, seed: 20 },
      { a: 2, seed: 30 },
    ])
  })

  it('args: when a template function or getSeed throws, they are what the search has picked by then', () => {
    const iterationModes: ModeConfig[] = [
      { mode: 'forward', limitTests: 1 },
      { mode: 'backward', limitTests: 1 },
    ]

    const iterator = new VariantsIterator<{ a: number; b: number }>({
      templates: {
        a: [1, 2, 3],
        b: ({ a }) => {
          if (a === 3) {
            throw new Error('template')
          }
          return [0]
        },
      },
      iterationModes,
      clockInternal: clockReal,
    })
    expect(iterator.next()).toEqual({ a: 1, b: 0 })
    expect(iterator.indexes).toEqual([0, 0])
    expect(iterator.next()).toBeNull()
    expect(iterator.nextMode()).toBe(true)
    expect(() => iterator.next()).toThrow('template')
    expect(iterator.args).toEqual({ a: 3, b: undefined })

    // In its second turn, forward already stands at a=2, and backward has moved after it
    const iteratorWithSeed = createIterator(5, {
      getSeed: ({ tests }) => {
        if (tests === 2) {
          throw new Error('getSeed')
        }
      },
      iterationModes,
    })
    for (const a of [1, 5]) {
      expect(iteratorWithSeed.next()).toEqual({ a, seed: undefined })
      expect(iteratorWithSeed.next()).toBeNull()
      expect(iteratorWithSeed.nextMode()).toBe(true)
    }
    expect(() => iteratorWithSeed.next()).toThrow('getSeed')
    expect(iteratorWithSeed.args).toEqual({ a: 2 })
  })

  it('findByArgs: gives the values of the templates in place of equal ones, and the seed if there is one', () => {
    const values = [{ id: 1 }, { id: 2 }]
    const iterator = new VariantsIterator<{ a: object; b?: number }>({
      templates: { a: values, b: [3, undefined] },
      equals: deepEqualJsonLike,
      clockInternal: clockReal,
    })
    const variant = iterator.findByArgs({ a: { id: 2 }, seed: null })
    expect(iterator.findByArgs({ a: { id: 1 }, b: 3 })).toStrictEqual({
      args: { a: values[0], b: 3 },
      indexes: [0, 0],
    })
    expect(variant).toStrictEqual({
      args: { a: values[1], b: undefined, seed: null },
      indexes: [1, 1],
    })
    expect(variant?.args.a).toBe(values[1])
  })

  it('getArgNamesWithoutTemplate', () => {
    const iterator = createIterator(1, {})
    expect(iterator.getArgNamesWithoutTemplate({ a: 5, seed: 1 })).toEqual([])
    const argsWithUnknown = { a: 1, b: 2, c: 3 }
    expect(iterator.getArgNamesWithoutTemplate(argsWithUnknown)).toEqual([
      'b',
      'c',
    ])
  })

  it('extendTemplates and findByArgs: the templates of the user and the places of the modes stay as they are', () => {
    const a = Object.freeze([1, 2])
    const templates = { a }
    const iterator = new VariantsIterator<Args>({
      templates,
      clockInternal: clockReal,
    })
    expect(iterator.findByArgs({ a: 5 })).toBeNull()
    iterator.extendTemplates([{ a: 5 }, { a: 4 }])
    expect(templates.a).toBe(a)

    expect(iterator.next()).toEqual({ a: 1 })
    expect(iterator.findByArgs({ a: 5 })?.indexes).toEqual([2])
    expect(iterator.findByArgs({ a: 4 })?.indexes).toEqual([3])
    expect(getTurns(iterator)).toBe('f254')
  })

  it('mode and modeIndex: the mode that has the turn', () => {
    const iterationModes: ModeConfig[] = [
      { mode: 'forward', limitTests: 1 },
      { mode: 'backward', limitTests: 1 },
    ]
    const iterator = createIterator(2, { iterationModes })
    for (const modeIndex of [0, 1, 0, 1]) {
      expect(iterator.modeIndex).toBe(modeIndex)
      expect(iterator.mode).toBe(iterationModes[modeIndex])
      iterator.next()
      iterator.next()
      iterator.nextMode()
    }
    expect(iterator.nextMode()).toBe(false)
  })

  it('an unknown mode throws before the first test', () => {
    const iterationModes = [
      { mode: 'forward' },
      { mode: 'other' },
    ] as ModeConfig[]
    expect(() => createIterator(1, { iterationModes })).toThrow(
      'unknown mode: other',
    )
  })
})
