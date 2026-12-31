import {
  deepEqualJsonLike,
  formatAny,
  type Obj,
  Random,
  randomFloat,
  randomInt,
  randomItem,
} from '@flemist/simple-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateFindBestErrorOptions } from '../-test/generators/generateFindBestErrorOptions'
import { generateTemplate } from '../-test/generators/generateTemplate'
import { getVariants } from '../-test/helpers/getVariants'
import { isVariantLeftAfterError } from '../-test/helpers/isVariantLeftAfterError'
import type { TestArgs } from '../-test/types'
import type { LimitArgOnErrorOptions } from '../types'
import type { FailedVariant, TestVariantsTemplates } from './types'
import { VariantCursor, type VariantCursorOptions } from './VariantCursor'

type Args = Record<string, number>

const GENERATOR_OPTIONS = {
  argType: null,
  argValueType: null,
  withNewObjects: null,
  argsCountMax: 4,
  argValuesCountMax: 3,
  findBestError: true,
  withEquals: null,
  limitArgOnError: null,
  includeErrorVariant: null,
  dontThrowIfError: null,
}

const MOVES_WITHOUT_TARGET = [
  'moveToNext',
  'moveToPrev',
  'moveToRandom',
] as const
const MOVES = [
  ...MOVES_WITHOUT_TARGET,
  'moveTo',
  'moveToIndexes',
  'setLimit',
] as const

/** Moves the cursor until no variant is left. Gives each variant as a text, such as 1-2 for a=1 b=2, or {} without args */
function getCycle(
  cursor: VariantCursor<Args>,
  move: 'moveToNext' | 'moveToPrev',
): string {
  const variants: string[] = []
  while (cursor[move]()) {
    variants.push(Object.values(cursor.args).join('-') || '{}')
  }
  return variants.join(' ')
}

function reverse(cycle: string): string {
  return cycle.split(' ').reverse().join(' ')
}

/** Lets Math.random take its numbers from rnd, so that the cursor makes the same random moves in each run of a test */
function mockRandom(rnd: Random): void {
  vi.spyOn(Math, 'random').mockImplementation(() => randomFloat(rnd, 0, 1))
}

/** Gives the variant of the templates with these indexes, as setLimit takes the failed one */
function getVariant<VariantArgs extends Obj>(
  templates: TestVariantsTemplates<VariantArgs>,
  indexes: readonly number[],
): FailedVariant {
  const cursor = new VariantCursor({ templates })
  if (!cursor.moveToIndexes(indexes)) {
    throw new Error(
      `[test][getVariant] the templates give no variant with the indexes ${indexes.join(', ')}`,
    )
  }
  return { argValues: [...cursor.argValues], indexes }
}

describe('VariantCursor', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('base', () => {
    function test(
      templates: TestVariantsTemplates<Args>,
      expected: string,
    ): void {
      const cursor = new VariantCursor({ templates })
      const argsEmpty = Object.fromEntries(
        Object.keys(templates).map(o => [o, undefined]),
      )
      // After the last variant, the next cycle begins
      for (let i = 0; i < 2; i++) {
        for (const move of ['moveToNext', 'moveToPrev'] as const) {
          expect(cursor.args).toStrictEqual(argsEmpty)
          expect(cursor.indexes).toEqual([])
          expect(cursor.isAllowed()).toBe(false)
          expect(getCycle(cursor, move)).toBe(
            move === 'moveToNext' ? expected : reverse(expected),
          )
        }
      }
    }

    test({}, '{}')
    test({ a: [] }, '')
    test({ a: [1] }, '1')
    test({ a: [1, 2, 3] }, '1 2 3')
    test({ a: [1, 2], b: [] }, '')
    test({ a: [], b: [1, 2] }, '')
    test({ a: [1, 2], b: [3, 4] }, '1-3 1-4 2-3 2-4')
    test({ a: [1, 2], b: [3], c: [4, 5] }, '1-3-4 1-3-5 2-3-4 2-3-5')

    test({ a: () => [1, 2] }, '1 2')
    test({ a: [1, 2], b: () => [] }, '')
    test({ a: [1, 2], b: ({ a }) => [a, a + 1] }, '1-1 1-2 2-2 2-3')
    test({ a: [1, 2, 3], b: ({ a }) => (a === 2 ? [] : [4]) }, '1-4 3-4')
    test({ a: [1, 2, 3], b: ({ a }) => (a === 2 ? [4, 5] : []) }, '2-4 2-5')
    test(
      {
        a: [1, 2],
        b: ({ a }) => (a === 1 ? [1, 2, 3] : [4]),
        c: ({ a, b }) => (b === 2 ? [5, 6] : a === 2 ? [7] : []),
      },
      '1-2-5 1-2-6 2-4-7',
    )
  })

  it('setLimit: leaves only the variants before the failed one', () => {
    const templates = { a: [1, 2, 3], b: [1, 2, 3] }

    function test(
      options: Omit<VariantCursorOptions<Args>, 'templates'>,
      limitIndexes: readonly number[],
      expected: string,
    ): void {
      const cursor = new VariantCursor<Args>({ templates, ...options })
      cursor.setLimit(getVariant(templates, limitIndexes))
      expect(getCycle(cursor, 'moveToNext')).toBe(expected)
      expect(getCycle(cursor, 'moveToPrev')).toBe(reverse(expected))
      expect(cursor.moveToRandom()).toBe(expected !== '')
    }

    test({}, [0, 0], '')
    test({}, [0, 1], '1-1')
    test({}, [1, 0], '1-1 1-2 1-3')
    test({}, [1, 1], '1-1 1-2 1-3 2-1')
    test({ includeErrorVariant: true }, [0, 0], '1-1')
    test({ includeErrorVariant: true }, [1, 1], '1-1 1-2 1-3 2-1 2-2')
    // Each arg by itself, so also b=3 with a=1
    test({ limitArgOnError: true }, [1, 1], '1-1 1-2 2-1')
    test(
      { limitArgOnError: true, includeErrorVariant: true },
      [1, 1],
      '1-1 1-2 2-1 2-2',
    )
    test({ limitArgOnError: ({ name }) => name === 'b' }, [1, 1], '1-1 1-2 2-1')
    test(
      { limitArgOnError: ({ name }) => name === 'a' },
      [1, 1],
      '1-1 1-2 1-3 2-1',
    )
  })

  it('setLimit: the cursor keeps its place, also at a variant that the limit excludes', () => {
    const templates = { a: [1, 2, 3], b: [1, 2, 3] }

    // The cursor stands at 2-3 when the limit comes
    function test(
      options: Omit<VariantCursorOptions<Args>, 'templates'>,
      limitIndexes: readonly number[],
      isAllowed: boolean,
      next: string | null,
      prev: string | null,
    ): void {
      for (const [move, expected] of [
        ['moveToNext', next],
        ['moveToPrev', prev],
      ] as const) {
        const cursor = new VariantCursor<Args>({ templates, ...options })
        expect(cursor.moveTo({ a: 2, b: 3 })).toBe(true)
        cursor.setLimit(getVariant(templates, limitIndexes))
        expect(cursor.args).toEqual({ a: 2, b: 3 })
        expect(cursor.indexes).toEqual([1, 2])
        expect(cursor.isAllowed()).toBe(isAllowed)
        expect(
          cursor[move]() ? Object.values(cursor.args).join('-') : null,
        ).toBe(expected)
        expect(cursor.isAllowed()).toBe(expected != null)
      }
    }

    test({}, [2, 2], true, '3-1', '2-2')
    test({}, [2, 0], true, null, '2-2')
    test({}, [1, 2], false, null, '2-2')
    test({ includeErrorVariant: true }, [1, 2], true, null, '2-2')
    test({}, [1, 0], false, null, '1-3')
    test({}, [0, 1], false, null, '1-1')
    test({}, [0, 0], false, null, null)
    test({ limitArgOnError: true }, [2, 2], true, '3-1', '2-2')
    test({ limitArgOnError: true }, [2, 1], false, '3-1', '2-2')
    test({ limitArgOnError: true }, [2, 0], false, null, '2-1')
  })

  it('setLimit with limitArgOnError: a list of a template function is limited only if it is the same list as in the failed variant', () => {
    type Item = { id: number }
    type ItemArgs = { a: number; b: number | Item }

    function getItems(): Item[] {
      return [{ id: 0 }, { id: 1 }, { id: 2 }]
    }

    function equals(x: Item, y: Item): boolean {
      return x.id === y.id
    }

    // The cursor gets the limit of the variant with these indexes. `expected` are the variants that it leaves, an object
    // by its id
    function test(
      templateB: (args: ItemArgs) => (number | Item)[],
      limitIndexes: readonly number[],
      expected: string,
      options?: Omit<VariantCursorOptions<ItemArgs>, 'templates'>,
    ): void {
      const templates: TestVariantsTemplates<ItemArgs> = {
        a: [1, 2, 3],
        b: templateB,
      }
      const cursor = new VariantCursor({
        templates,
        limitArgOnError: true,
        ...options,
      })
      cursor.setLimit(getVariant(templates, limitIndexes))
      const variants: string[] = []
      while (cursor.moveToNext()) {
        const { a, b } = cursor.args
        variants.push(`${a}-${typeof b === 'object' ? b.id : b}`)
      }
      expect(variants.join(' ')).toBe(expected)
    }

    // The same values at each call, so the limit is that of an array, also if a value comes twice
    test(() => [0, 1, 2], [2, 1], '1-0 1-1 2-0 2-1 3-0')
    test(() => [1, 5, 1, 7], [2, 2], '1-1 1-5 1-1 2-1 2-5 2-1 3-1 3-5')

    // Every other list keeps all its values. Here the other lists have the failed value 1 at another place, and then go
    // on like the list of a=3
    test(
      ({ a }) => (a === 3 ? [1, 2] : [0, 1, 2]),
      [2, 0],
      '1-0 1-1 1-2 2-0 2-1 2-2',
    )
    // They end earlier than the list of a=3
    test(({ a }) => [0, 1, 2].slice(0, a), [2, 0], '1-0 2-0 2-1')
    // They are longer
    test(
      ({ a }) => (a === 3 ? [0, 1] : [0, 1, 2]),
      [2, 0],
      '1-0 1-1 1-2 2-0 2-1 2-2',
    )
    // They lack the failed value 9, and have the same values after its place
    test(
      ({ a }) => (a === 3 ? [9, 1, 2] : [0, 1, 2]),
      [2, 0],
      '1-0 1-1 1-2 2-0 2-1 2-2',
    )
    // They have the same values in another order
    test(
      ({ a }) => (a === 3 ? [0, 1, 2] : [0, 2, 1]),
      [2, 0],
      '1-0 1-2 1-1 2-0 2-2 2-1',
    )
    // They differ only before the failed value 1
    test(
      ({ a }) => (a === 3 ? [8, 1, 2] : [0, 1, 2]),
      [2, 1],
      '1-0 1-1 1-2 2-0 2-1 2-2 3-8',
    )

    // Objects that a function makes anew at each call are the same value only by equals
    test(getItems, [2, 1], '1-0 1-1 1-2 2-0 2-1 2-2 3-0')
    test(getItems, [2, 1], '1-0 1-1 2-0 2-1 3-0', { equals })
    // This equals throws for undefined, so it should not get the places that only the longer one of two lists has
    test(({ a }) => getItems().slice(0, a), [2, 0], '1-0 2-0 2-1', { equals })
    test(
      ({ a }) => getItems().slice(0, a === 3 ? 2 : 3),
      [2, 0],
      '1-0 1-1 1-2 2-0 2-1 2-2',
      { equals },
    )
  })

  it('limitArgOnError as a function: is asked only for the same list as in the failed variant, and only if it has values after the failed one', () => {
    // The lists of a=0 and a=2 are the same
    const LISTS = [
      [1, 2],
      [0, 1, 2],
      [1, 2],
    ]
    const templates: TestVariantsTemplates<Args> = {
      a: [0, 1, 2],
      b: ({ a }) => LISTS[a],
    }

    // `expectedCall` is what each call should get, or null if there should be none
    function test(
      limitIndexes: readonly number[],
      expected: string,
      expectedCall: LimitArgOnErrorOptions | null,
    ): void {
      const calls: LimitArgOnErrorOptions[] = []
      const cursor = new VariantCursor({
        templates,
        limitArgOnError: options => {
          calls.push(options)
          return true
        },
      })
      cursor.setLimit(getVariant(templates, limitIndexes))
      expect(getCycle(cursor, 'moveToNext')).toBe(expected)
      expect(calls.length > 0).toBe(expectedCall != null)
      for (const call of calls) {
        expect(call).toEqual(expectedCall)
      }
    }

    test([2, 0], '0-1 1-0 1-1 1-2', {
      name: 'b',
      values: [1, 2],
      maxValueIndex: 0,
    })
    test([2, 1], '0-1 0-2 1-0 1-1 1-2 2-1', null)
  })

  it('setLimit: equals gets only the values of a template function, and only with limitArgOnError', () => {
    function test(
      templateB: TestVariantsTemplates<Args>['b'],
      limitArgOnError: boolean,
      expected: string,
      isEqualsCalled: boolean,
    ): void {
      const equals = vi.fn((x: number, y: number) => x === y)
      const templates: TestVariantsTemplates<Args> = {
        a: [1, 2, 3],
        b: templateB,
      }
      const cursor = new VariantCursor({ templates, limitArgOnError, equals })
      // The failed variant is a=3 b=1
      cursor.setLimit(getVariant(templates, [2, 0]))

      expect(getCycle(cursor, 'moveToNext')).toBe(expected)
      expect(equals.mock.calls.length > 0).toBe(isEqualsCalled)
    }

    test([1, 2], false, '1-1 1-2 2-1 2-2', false)
    test([1, 2], true, '1-1 2-1', false)
    test(() => [1, 2], false, '1-1 1-2 2-1 2-2', false)
    test(() => [1, 2], true, '1-1 2-1', true)
  })

  it('setLimit: a template function that gives fewer values for the same args than for the failed variant keeps all of them', () => {
    let callsCount = 0
    const templates: TestVariantsTemplates<Args> = {
      // Three values at its first call, which makes the failed variant, and one value at each later call
      a: () => {
        callsCount++
        return callsCount === 1 ? [1, 2, 3] : [1]
      },
    }
    const failedVariant = getVariant(templates, [2])
    const cursor = new VariantCursor({ templates })
    cursor.setLimit(failedVariant)

    expect(getCycle(cursor, 'moveToPrev')).toBe('1')
    expect(getCycle(cursor, 'moveToNext')).toBe('1')
  })

  it('templates without args: every move finds the one variant, until its own error excludes it', () => {
    function test(cursor: VariantCursor<Args>, isAllowed: boolean): void {
      expect(cursor.moveTo({})).toBe(isAllowed)
      expect(cursor.moveToIndexes([])).toBe(isAllowed)
      expect(cursor.moveToRandom()).toBe(isAllowed)
      expect(cursor.isAllowed()).toBe(isAllowed)
      expect(getCycle(cursor, 'moveToNext')).toBe('')
      expect(getCycle(cursor, 'moveToNext')).toBe(isAllowed ? '{}' : '')
      expect(getCycle(cursor, 'moveToPrev')).toBe(isAllowed ? '{}' : '')
    }

    for (const includeErrorVariant of [false, true]) {
      const cursor = new VariantCursor<Args>({
        templates: {},
        includeErrorVariant,
      })
      test(cursor, true)
      expect(cursor.moveToNext()).toBe(true)
      cursor.setLimit({ argValues: [], indexes: [] })
      expect(cursor.isAllowed()).toBe(includeErrorVariant)
      test(cursor, includeErrorVariant)
    }
  })

  it('moveTo', () => {
    type Item = { id: number }
    const templates: TestVariantsTemplates<{ a: number; b: Item }> = {
      a: [1, 2],
      b: ({ a }) => [{ id: a }, { id: a + 1 }],
    }
    const cursor = new VariantCursor({
      templates,
      equals: (x: Item | number, y: Item | number) =>
        typeof x === 'object' && typeof y === 'object'
          ? x.id === y.id
          : x === y,
    })

    function test(args: { a: number; b: Item }, expected: number[]): void {
      // The search does not depend on the variant where the cursor stands
      expect(cursor.moveToRandom()).toBe(true)
      expect(cursor.moveTo(args)).toBe(expected.length > 0)
      expect(cursor.indexes).toEqual(expected)
      expect(cursor.args).toEqual(expected.length > 0 ? args : {})
    }

    test({ a: 1, b: { id: 1 } }, [0, 0])
    test({ a: 2, b: { id: 3 } }, [1, 1])
    test({ a: 3, b: { id: 3 } }, [])
    // The template gives this value of b only for a=2
    test({ a: 1, b: { id: 3 } }, [])
    cursor.setLimit(getVariant(templates, [1, 0]))
    test({ a: 1, b: { id: 2 } }, [0, 1])
    test({ a: 2, b: { id: 2 } }, [])
    test({ a: 2, b: { id: 3 } }, [])
  })

  it('moveTo: without equals, an object has to be that of the template. equals never gets undefined', () => {
    const item = {}
    const cursor = new VariantCursor<{ a: object }>({
      templates: { a: [item] },
    })
    expect(cursor.moveTo({ a: {} })).toBe(false)
    expect(cursor.moveTo({ a: item })).toBe(true)

    const equals = vi.fn(() => true)
    const templates = { a: [1, undefined] }
    const cursorWithEquals = new VariantCursor<{ a: undefined | number }>({
      templates,
      equals,
    })
    expect(cursorWithEquals.moveTo({ a: undefined })).toBe(true)
    expect(cursorWithEquals.indexes).toEqual([1])
    expect(equals).not.toHaveBeenCalled()
  })

  it('moveTo: a missing arg gets undefined if its template gives it, and otherwise the first value', () => {
    type OptionalArgs = Record<string, number | undefined>

    function test(
      templates: TestVariantsTemplates<OptionalArgs>,
      args: OptionalArgs,
      expected: number[],
    ): void {
      const cursor = new VariantCursor({ templates })
      expect(cursor.moveTo(args)).toBe(expected.length > 0)
      expect(cursor.indexes).toEqual(expected)
    }

    test({ a: [1, 2] }, {}, [0])
    test({ a: [1, 2] }, { a: undefined }, [0])
    test({ a: [1, 2], b: [3, 4] }, { a: 2 }, [1, 0])
    test({ a: [1, 2], b: [3, 4] }, { b: 4 }, [0, 1])
    test({ a: [1, 2], b: [3, undefined] }, { a: 2 }, [1, 1])
    test({ a: [1, 2], b: [3, 4] }, { b: 5 }, [])
    // The function gets the first value of a
    test({ a: [1, 2], b: ({ a }) => (a === 1 ? [3] : [4]) }, { b: 3 }, [0, 0])
    test({ a: [1, 2], b: ({ a }) => (a === 1 ? [3] : [4]) }, { b: 4 }, [])
    test({ a: [1, 2], b: ({ a }) => (a === 1 ? [] : [3]) }, { a: 1 }, [])
    // Each object inherits this name from Object.prototype
    test({ a: [1], constructor: [2, 3] }, { a: 1 }, [0, 0])
  })

  it('moveToIndexes: finds no variant if an arg has fewer values, or if the limit excludes the variant', () => {
    const templates: TestVariantsTemplates<Args> = {
      a: [1, 2, 3, 4],
      b: ({ a }) => [5, 6, 7, 8].slice(0, a - 1),
    }
    const cursor = new VariantCursor({ templates })

    function test(indexes: readonly number[], expected: string | null): void {
      // The move does not depend on the variant where the cursor stands
      expect(cursor.moveToRandom()).toBe(true)
      expect(cursor.moveToIndexes(indexes)).toBe(expected != null)
      expect(
        cursor.indexes.length > 0 ? Object.values(cursor.args).join('-') : null,
      ).toBe(expected)
    }

    test([1, 0], '2-5')
    test([3, 2], '4-7')
    // The template gives two values of b for a=3, and none for a=1
    test([2, 2], null)
    test([0, 0], null)
    test([4, 0], null)
    cursor.setLimit(getVariant(templates, [2, 1]))
    test([2, 0], '3-5')
    test([1, 0], '2-5')
    test([2, 1], null)
    test([3, 0], null)
  })

  it('moveToRandom: each value that leads to a variant has the same chance', () => {
    const COUNT = 10_000
    const VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    mockRandom(new Random(1))

    // Each of the variants should come equally often
    function test(
      templates: TestVariantsTemplates<Args>,
      limitIndexes: null | readonly number[],
      variants: string,
    ): void {
      const cursor = new VariantCursor({ templates })
      if (limitIndexes) {
        cursor.setLimit(getVariant(templates, limitIndexes))
      }
      const counts: Record<string, number> = {}
      for (let i = 0; i < COUNT; i++) {
        const variant = cursor.moveToRandom()
          ? Object.values(cursor.args).join('-')
          : 'none'
        counts[variant] = (counts[variant] ?? 0) + 1
      }
      expect(new Set(Object.keys(counts))).toEqual(new Set(variants.split(' ')))
      const countExpected = COUNT / Object.keys(counts).length
      for (const count of Object.values(counts)) {
        expect(Math.abs(count / countExpected - 1)).toBeLessThan(0.1)
      }
    }

    test({ a: [1, 2], b: [1, 2] }, null, '1-1 1-2 2-1 2-2')
    test(
      { a: VALUES, b: ({ a }) => (a < 3 ? [1, 2] : []) },
      null,
      '0-1 0-2 1-1 1-2 2-1 2-2',
    )
    test(
      { a: VALUES, b: ({ a }) => [a], c: ({ b }) => (b > 7 ? [1, 2] : []) },
      null,
      '8-8-1 8-8-2 9-9-1 9-9-2',
    )
    test({ a: [1, 2], b: [1, 2, 3] }, [1, 0], '1-1 1-2 1-3')
    test({ a: [1, 2], b: () => [] }, null, 'none')
  })

  it('random moves on random templates are the same as those of a simple model', () => {
    const RUNS_COUNT = 5000
    for (let seed = 0; seed < RUNS_COUNT; seed++) {
      expect(findWrongMove(new Random(seed)), `seed: ${seed}`).toBe(null)
    }
  })
})

/**
 * Makes random moves of a cursor on random templates, and compares each with a simple model, which finds the place of the
 * cursor in the list of all variants. Returns a text about the first move that differs, or null
 */
function findWrongMove(rnd: Random): string | null {
  const MOVES_COUNT = 30
  mockRandom(rnd)
  const templates = generateTemplate(rnd, GENERATOR_OPTIONS)
  const options = generateFindBestErrorOptions(
    rnd,
    GENERATOR_OPTIONS,
    templates,
  )
  const cursor = new VariantCursor<TestArgs>({ templates, ...options })
  const argsEmpty = Object.fromEntries(
    Object.keys(templates).map(o => [o, undefined]),
  )
  const variants = getVariants(templates)
  // The indexes of the variant where the cursor should stand, and of the failed one. -1 means that there is none
  let place = -1
  let limit = -1

  function isAllowed(index: number): boolean {
    return (
      limit < 0 ||
      isVariantLeftAfterError(
        variants,
        index,
        limit,
        options?.limitArgOnError,
        options?.equals,
      ) ||
      (index === limit && !!options?.includeErrorVariant)
    )
  }

  function getAllowed(): boolean[] {
    return variants.map((_, index) => isAllowed(index))
  }

  // Each function sets the place that is right after the move, and returns whether the cursor has found a variant
  const moves = {
    moveToNext(): boolean {
      place = getAllowed().indexOf(true, place + 1)
      return cursor.moveToNext()
    },
    moveToPrev(): boolean {
      const allowed = getAllowed()
      const end = place < 0 ? allowed.length : place
      place = allowed.slice(0, end).lastIndexOf(true)
      return cursor.moveToPrev()
    },
    moveToRandom(): boolean {
      const isFound = cursor.moveToRandom()
      const allowed = getAllowed()
      const index = variants.findIndex(o =>
        deepEqualJsonLike(o.indexes, cursor.indexes),
      )
      // Each allowed variant is right
      place = allowed[index] ? index : allowed.indexOf(true)
      return isFound
    },
    moveTo(): boolean {
      const index = randomInt(rnd, 0, variants.length)
      const { args, newObjectArgs } = variants[index]
      // Without equals, an object that the template makes anew at each call is never found
      const canFind = options?.equals != null || newObjectArgs.length === 0
      place = canFind && isAllowed(index) ? index : -1
      return cursor.moveTo(args)
    },
    moveToIndexes(): boolean {
      const index = randomInt(rnd, 0, variants.length)
      place = isAllowed(index) ? index : -1
      return cursor.moveToIndexes(variants[index].indexes)
    },
    setLimit(): boolean {
      limit = randomInt(rnd, 0, variants.length)
      cursor.setLimit(variants[limit])
      return place >= 0
    },
  }

  for (let i = 0; i < MOVES_COUNT; i++) {
    const move = randomItem(
      rnd,
      variants.length > 0 ? MOVES : MOVES_WITHOUT_TARGET,
    )
    const isFound = moves[move]()

    const expected = {
      isFound: place >= 0,
      isAllowed: place >= 0 && isAllowed(place),
      indexes: variants[place]?.indexes ?? [],
      args: { ...argsEmpty, ...variants[place]?.args },
    }
    const actual = {
      isFound,
      isAllowed: cursor.isAllowed(),
      indexes: cursor.indexes,
      args: cursor.args,
    }
    if (!deepEqualJsonLike(actual, expected)) {
      return `move ${i}: ${move}, limit: ${formatAny(variants[limit]?.indexes)}, actual: ${formatAny(actual)}; expected: ${formatAny(expected)}`
    }
  }
  return null
}
