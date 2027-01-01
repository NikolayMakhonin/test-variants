import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModeConfig } from '../types'
import { ModeCursor } from './ModeCursor'
import type { FailedVariant } from './types'

type Args = { a: number }

function createCursor(
  variantsCount: number,
  config: ModeConfig,
): ModeCursor<Args> {
  return new ModeCursor(config, { templates: { a: getValues(variantsCount) } })
}

/** Gives the values of `a` in the templates of a cursor of createCursor */
function getValues(variantsCount: number): number[] {
  return Array.from({ length: variantsCount }, (_, i) => i + 1)
}

/**
 * Gives the variant of a cursor of createCursor with so many variants whose value has this index, as setLimit takes the
 * failed one
 */
function getVariant(variantsCount: number, index: number): FailedVariant {
  return { argValues: [getValues(variantsCount)], indexes: [index] }
}

/**
 * Begins so many tests. Gives the value of `a` in each of them, `|` where the mode has completed its cycles, and `-` at the
 * end if no variant is left
 */
function getTests(cursor: ModeCursor<Args>, count: number): string {
  let result = ''
  for (let i = 0; i < count; i++) {
    const { completedCount } = cursor
    if (!cursor.findVariant()) {
      return `${result}-`
    }
    result += '|'.repeat(cursor.completedCount - completedCount)
    result += String(cursor.beginTest().a)
  }
  return result
}

describe('ModeCursor', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('goes through the variants without an end, and counts how often it has made its cycles', () => {
    function test(
      variantsCount: number,
      config: ModeConfig,
      expected: string,
    ): void {
      const count = expected.replaceAll('|', '').length
      expect(getTests(createCursor(variantsCount, config), count)).toBe(
        expected,
      )
    }

    test(0, { mode: 'forward' }, '-')
    test(1, { mode: 'forward' }, '1|1|1')
    test(3, { mode: 'forward' }, '123|123|1')
    test(3, { mode: 'backward' }, '321|321|3')
    test(0, { mode: 'random' }, '-')
    test(1, { mode: 'random' }, '1111')

    test(2, { mode: 'forward', cycles: 2 }, '1212|1212|1')
    test(2, { mode: 'forward', attemptsPerVariant: 3 }, '111222|111222|1')
    test(1, { mode: 'backward', cycles: 2, attemptsPerVariant: 2 }, '1111|1')
    test(2, { mode: 'forward', cycles: null, attemptsPerVariant: null }, '12|1')
  })

  it('findVariant: finds the same variant until its last test has begun', () => {
    const cursor = createCursor(2, { mode: 'forward', attemptsPerVariant: 2 })
    expect(cursor.args).toEqual({})
    for (const a of [1, 1, 2, 2, 1]) {
      for (let i = 0; i < 3; i++) {
        expect(cursor.findVariant()).toBe(true)
        expect(cursor.args).toEqual({ a })
      }
      expect(cursor.beginTest()).toEqual({ a })
      expect(cursor.args).toEqual({ a })
      expect(cursor.indexes).toEqual([a - 1])
    }
    expect(cursor.completedCount).toBe(1)
  })

  it('beginTest: gives each test args of its own', () => {
    const cursor = createCursor(2, { mode: 'forward' })
    cursor.findVariant()
    const args = cursor.beginTest()
    cursor.findVariant()
    expect(cursor.args).toEqual({ a: 2 })
    expect(args).toEqual({ a: 1 })
  })

  it('setLimit: a variant that it excludes is not tested, also with attempts left', () => {
    const cursor = createCursor(4, { mode: 'forward', attemptsPerVariant: 2 })
    expect(getTests(cursor, 5)).toBe('11223')
    // The error of 3, which has an attempt left
    cursor.setLimit(getVariant(4, 2))
    expect(getTests(cursor, 5)).toBe('|1122|1')
    // An error of 2, while the cursor stands at 1
    cursor.setLimit(getVariant(4, 1))
    expect(getTests(cursor, 3)).toBe('1|11')
    cursor.setLimit(getVariant(4, 0))
    expect(getTests(cursor, 3)).toBe('-')
    expect(getTests(cursor, 3)).toBe('-')
  })

  it('nearBestError: after an error, the near variants come in turn, and random ones between them more and more often', () => {
    // Each random move goes to the same place too, because Math.random always gives the same number
    function test(
      random: number,
      nearBestError: null | undefined | boolean,
      beforeError: string,
      afterError: string,
      afterNextError: string,
    ): void {
      vi.spyOn(Math, 'random').mockReturnValue(random)
      const cursor = createCursor(9, { mode: 'random', nearBestError })
      expect(getTests(cursor, beforeError.length)).toBe(beforeError)
      // Near a=6 are a=1, a=4, and a=5
      cursor.setLimit(getVariant(9, 5))
      expect(getTests(cursor, afterError.length)).toBe(afterError)
      // Near a=4 are a=1 and a=3
      cursor.setLimit(getVariant(9, 3))
      expect(getTests(cursor, afterNextError.length)).toBe(afterNextError)
    }

    test(0, true, '11', '1451451', '13131')
    test(0.5, true, '55', '1454444', '13333')
    test(0.99, true, '99', '1555555', '13333')
    for (const nearBestError of [null, undefined, false]) {
      test(0, nearBestError, '11', '1111111', '11111')
      test(0.5, nearBestError, '55', '4444444', '33333')
    }
  })

  it('nearBestError: a random variant comes in place of a near one that the templates do not give', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const cursor = new ModeCursor<{ a: number; b: number }>(
      { mode: 'random', nearBestError: true },
      { templates: { a: [1, 2, 3], b: ({ a }) => (a === 1 ? [] : [a]) } },
    )
    // Near a=3 are a=1, for which the template gives no value of b, and a=2
    cursor.setLimit({ argValues: [[1, 2, 3], [3]], indexes: [2, 0] })
    for (let i = 0; i < 4; i++) {
      expect(cursor.findVariant()).toBe(true)
      expect(cursor.beginTest()).toEqual({ a: 2, b: 2 })
    }
  })

  it('nearBestError: in a near variant, an arg that has not moved keeps its value, also at another place of its list', () => {
    type TwoArgs = { a: number; b: number | undefined }
    vi.spyOn(Math, 'random').mockReturnValue(0)

    // `expected` are the first tests after the error of this variant, such as 1-2 for a=1 b=2
    function test(
      templateB: (args: TwoArgs) => (number | undefined)[],
      failedVariant: FailedVariant,
      expected: string,
    ): void {
      const cursor = new ModeCursor<TwoArgs>(
        { mode: 'random', nearBestError: true },
        { templates: { a: [0, 1, 2], b: templateB } },
      )
      cursor.setLimit(failedVariant)
      const tests: string[] = []
      for (let i = 0, len = expected.split(' ').length; i < len; i++) {
        expect(cursor.findVariant()).toBe(true)
        tests.push(Object.values(cursor.beginTest()).join('-'))
      }
      expect(tests.join(' ')).toBe(expected)
    }

    // The list of b begins at the value of a, so b=3 has another index for each a
    test(
      ({ a }) => [0, 1, 2, 3].slice(a),
      {
        argValues: [
          [0, 1, 2],
          [2, 3],
        ],
        indexes: [2, 1],
      },
      '0-3 2-2 1-3',
    )
    // The value b=3 is the first one of the other lists, and the last one of the list of a=2
    test(
      ({ a }) => (a === 2 ? [7, 3] : [3, 9]),
      {
        argValues: [
          [0, 1, 2],
          [7, 3],
        ],
        indexes: [2, 1],
      },
      '0-3 2-7 1-3',
    )
    // The other lists of b lack its value 9, so b gets the value with the same index there, or the last one
    test(
      ({ a }) => (a === 2 ? [7, 8, 9] : [0, 1]),
      {
        argValues: [
          [0, 1, 2],
          [7, 8, 9],
        ],
        indexes: [2, 2],
      },
      '0-1 2-7 1-1 2-8',
    )
    // Only a saved variant has the failed value of b, so its index comes after those of the list, and b gets the last value,
    // not undefined, which the list has too, and which the text shows as nothing
    const VALUES = [undefined, 8]
    for (const templateB of [() => VALUES, () => [...VALUES]]) {
      test(
        templateB,
        { argValues: [[0, 1, 2], VALUES], indexes: [2, 2] },
        '0-8 2- 1-8 2-8',
      )
    }
  })

  it('nearBestError: equals gets only the objects that a template function makes anew', () => {
    class Item {
      readonly id: number
      constructor(id: number) {
        this.id = id
      }
    }
    const items = [new Item(1), new Item(2), new Item(3)]
    vi.spyOn(Math, 'random').mockReturnValue(0)
    for (const [a, isEqualsCalled] of [
      [items, false],
      [() => items.map(o => new Item(o.id)), true],
    ] as const) {
      const equals = vi.fn((x: Item, y: Item) => x.id === y.id)
      const cursor = new ModeCursor<{ a: Item }>(
        { mode: 'random', nearBestError: true },
        { templates: { a }, equals },
      )
      cursor.setLimit({ argValues: [items], indexes: [2] })
      for (const id of [1, 2]) {
        expect(cursor.findVariant()).toBe(true)
        expect(cursor.beginTest().a.id).toBe(id)
      }
      expect(equals.mock.calls.length > 0).toBe(isEqualsCalled)
    }
  })

  it('canTest: 0 as cycles, attemptsPerVariant, or limitTests turns a mode off', () => {
    function test(options: Omit<ModeConfig, 'mode'>, expected: boolean): void {
      const config = { mode: 'forward', ...options } as ModeConfig
      const cursor = createCursor(1, config)
      expect(cursor.config).toBe(config)
      expect(cursor.canTest).toBe(expected)
    }

    test({}, true)
    for (const name of ['cycles', 'attemptsPerVariant', 'limitTests']) {
      test({ [name]: null }, true)
      test({ [name]: 1 }, true)
      test({ [name]: 0 }, false)
      test({ [name]: -1 }, false)
    }
    test({ limitTime: 0 }, true)
  })

  it('an unknown mode throws', () => {
    expect(() => createCursor(1, { mode: 'other' } as never)).toThrow(
      '[test-variants] mode (other) should be one of: forward, backward, random',
    )
  })
})
