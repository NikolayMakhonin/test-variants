import { describe, expect, it } from 'vitest'
import { getOwnValue } from './getOwnValue'

describe('getOwnValue', () => {
  it('base', () => {
    function test(
      obj: Record<string, unknown>,
      key: string,
      expected: unknown,
    ): void {
      expect(getOwnValue(obj, key)).toBe(expected)
    }

    test({}, 'a', undefined)
    test({ a: undefined }, 'a', undefined)
    test({ a: null }, 'a', null)
    test({ a: 0 }, 'a', 0)
    test({ b: 1 }, 'a', undefined)
    // Each object inherits these from Object.prototype
    test({}, 'constructor', undefined)
    test({}, 'toString', undefined)
    test({ constructor: 1 }, 'constructor', 1)
    test(Object.create({ a: 1 }) as Record<string, unknown>, 'a', undefined)
  })
})
