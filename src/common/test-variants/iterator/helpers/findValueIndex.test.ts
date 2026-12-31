import { describe, expect, it, vi } from 'vitest'
import type { Equals } from '../../types'
import { findValueIndex } from './findValueIndex'

class Item {
  readonly id: number
  constructor(id: number) {
    this.id = id
  }
}

describe('findValueIndex', () => {
  function test(
    values: readonly unknown[],
    value: unknown,
    expected: number,
    equals?: null | Equals,
  ) {
    expect(findValueIndex(values, value, equals)).toBe(expected)
  }

  it('finds the first value with the same content', () => {
    test([], undefined, -1)
    test([1], 1, 0)
    test([1], 2, -1)
    test([1], '1', -1)
    test([1, 2, 2], 2, 1)
    test([null, undefined], undefined, 1)
    test([undefined], null, -1)
    test([0, NaN], NaN, 1)
    test([0, -0], -0, 1)
    test([-0, 0], 0, 1)
    test([1], 1, 0, null)

    test([{ id: 1 }, { id: 2 }, { id: 2 }], { id: 2 }, 1)
    test([{}, { id: undefined }, { id: null }], { id: null }, 2)
    test([[1], [1, 2]], [1, 2], 1)

    // An object of a class is the same only as itself
    const item = new Item(1)
    test([new Item(1), item], item, 1)
    test([{ id: 1 }, new Item(1)], new Item(1), -1)
  })

  it('equals: is asked only about two objects, and only if no value has the same content', () => {
    const equals = vi.fn((a: Item, b: Item) => a.id === b.id)
    const items = [new Item(1), new Item(2)]
    test(items, { id: 2 }, 1, equals)
    test(items, { id: 3 }, -1, equals)
    // An item of the list is the first argument
    expect(equals.mock.calls[0]).toEqual([items[0], { id: 2 }])
    expect(equals.mock.calls[0][0]).toBe(items[0])
    equals.mockClear()

    // This function takes any two objects without an id for the same, and would throw for null
    test([{ size: 10 }, { size: 20 }], { size: 20 }, 1, equals)
    test([1, 2], 3, -1, equals)
    test([null, undefined, 1], { id: 1 }, -1, equals)
    test([{ id: 1 }], null, -1, equals)
    test([vi.fn()], vi.fn(), -1, equals)
    expect(equals).not.toHaveBeenCalled()
  })
})
