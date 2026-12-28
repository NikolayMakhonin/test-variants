import { describe, expect, it } from 'vitest'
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
