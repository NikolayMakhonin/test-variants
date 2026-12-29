import {
  deepEqualJsonLike,
  formatAny,
  Random,
  randomFloat,
  randomInt,
  randomItem,
} from '@flemist/simple-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { generateFindBestErrorOptions } from '../-test/generators/generateFindBestErrorOptions'
import { generateTemplate } from '../-test/generators/generateTemplate'
import { getVariants } from '../-test/helpers/getVariants'
import { isVariantBetter } from '../-test/helpers/isVariantBetter'
import type { TestArgs } from '../-test/types'
import type { TestVariantsTemplates } from './types'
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
      cursor.setLimit(limitIndexes)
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
        cursor.setLimit(limitIndexes)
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
      cursor.setLimit([])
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
    cursor.setLimit([1, 0])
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

  it('moveToIndexes: an arg that has fewer values gets its last one', () => {
    const cursor = new VariantCursor<Args>({
      templates: {
        a: [1, 2, 3, 4],
        b: ({ a }) => [5, 6, 7, 8].slice(0, a - 1),
      },
    })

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
    test([2, 2], '3-6')
    test([9, 9], '4-7')
    // The template gives no value of b for a=1
    test([0, 0], null)
    cursor.setLimit([2, 1])
    test([2, 0], '3-5')
    test([1, 1], '2-5')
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
        cursor.setLimit(limitIndexes)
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
      isVariantBetter(variants, index, limit, options?.limitArgOnError) ||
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
      cursor.setLimit(variants[limit].indexes)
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
