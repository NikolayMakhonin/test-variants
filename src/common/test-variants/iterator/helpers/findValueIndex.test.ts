import { describe, expect, it } from 'vitest'
import { findValueIndex } from './findValueIndex'

describe('findValueIndex', () => {
  it('without equals', () => {
    function test(
      values: readonly unknown[],
      value: unknown,
      expected: number,
    ) {
      expect(findValueIndex(values, value)).toBe(expected)
      expect(findValueIndex(values, value, null)).toBe(expected)
    }

    const object = {}
    test([], undefined, -1)
    test([1], 1, 0)
    test([1], 2, -1)
    test([1], '1', -1)
    test([1, 2, 2], 2, 1)
    test([{}, object], object, 1)
    test([{}], {}, -1)
    test([null, undefined], undefined, 1)
    test([undefined], null, -1)
    test([0, NaN], NaN, 1)
    test([0, -0], -0, 1)
    test([-0, 0], 0, 1)
  })

  it('with equals', () => {
    function test(
      values: readonly number[],
      value: number,
      equals: (a: number, b: number) => boolean,
      expected: number,
    ) {
      expect(findValueIndex(values, value, equals)).toBe(expected)
    }

    test([], 1, () => true, -1)
    test([1, 2], 1, () => false, -1)
    test([1, 2], 3, () => true, 0)
    // An item is the first argument
    test([1, 2, 3], 2, (a, b) => a > b, 2)
    test([1, 2, 3], 2, (a, b) => a < b, 0)
  })
})
