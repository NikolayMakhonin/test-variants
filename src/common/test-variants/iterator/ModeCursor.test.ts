import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModeConfig } from '../types'
import { ModeCursor } from './ModeCursor'

type Args = { a: number }

function createCursor(
  variantsCount: number,
  config: ModeConfig,
): ModeCursor<Args> {
  const a = Array.from({ length: variantsCount }, (_, i) => i + 1)
  return new ModeCursor(config, { templates: { a } })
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
    cursor.setLimit([2])
    expect(getTests(cursor, 5)).toBe('|1122|1')
    // An error of 2, while the cursor stands at 1
    cursor.setLimit([1])
    expect(getTests(cursor, 3)).toBe('1|11')
    cursor.setLimit([0])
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
      cursor.setLimit([5])
      expect(getTests(cursor, afterError.length)).toBe(afterError)
      // Near a=4 are a=1 and a=3
      cursor.setLimit([3])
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
    cursor.setLimit([2, 0])
    for (let i = 0; i < 4; i++) {
      expect(cursor.findVariant()).toBe(true)
      expect(cursor.beginTest()).toEqual({ a: 2, b: 2 })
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
      'unknown mode: other',
    )
  })
})
