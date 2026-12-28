import { describe, expect, it } from 'vitest'
import { getNearIndexes } from './getNearIndexes'

describe('getNearIndexes', () => {
  function test(
    indexes: readonly number[],
    expected: readonly (readonly number[])[],
  ): void {
    expect(getNearIndexes(indexes)).toEqual(expected)
  }

  it('base', () => {
    test([], [])
    test([0], [])
    test([1], [[0]])
    test([2], [[0], [1]])
    test([3], [[0], [2]])
    test([4], [[0], [2], [3]])
    test([5], [[0], [3], [4]])
    test([100], [[0], [50], [75], [88], [94], [97], [99]])
  })

  it('several args: first each arg by its whole distance, then each one by a half of it, and so on', () => {
    test([0, 0], [])
    test([0, 1], [[0, 0]])
    test(
      [1, 1],
      [
        [0, 1],
        [1, 0],
      ],
    )
    test(
      [2, 0, 5],
      [
        [0, 0, 5],
        [2, 0, 0],
        [1, 0, 5],
        [2, 0, 3],
        [2, 0, 4],
      ],
    )
  })
})
