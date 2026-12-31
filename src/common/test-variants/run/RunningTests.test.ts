import { describe, expect, it } from 'vitest'
import { RunningTests } from './RunningTests'

describe('RunningTests', () => {
  it('base', () => {
    const runningTests = new RunningTests()
    expect(runningTests.findFirst(0)).toBeNull()

    const args = { a: 1 }
    const runningTest = runningTests.add(3, args)
    expect(runningTest.index).toBe(3)
    expect(runningTest.args).toBe(args)
    expect(runningTests.findFirst(0)).toBe(runningTest)
    expect(runningTests.findFirst(3)).toBe(runningTest)
    expect(runningTests.findFirst(4)).toBeNull()

    runningTests.delete(runningTest)
    expect(runningTests.findFirst(0)).toBeNull()
  })

  it('the tests can end in any order, also after others have started', () => {
    // Four tests start, two of them end, a fifth one starts, and the three that are left end
    function test(order: readonly number[]): void {
      const runningTests = new RunningTests()
      const added = [0, 1, 2, 3].map(o => runningTests.add(o, null))
      let left = [0, 1, 2, 3]

      function end(index: number): void {
        runningTests.delete(added[index])
        left = left.filter(o => o !== index)
        expect(getIndexes(runningTests), order.join()).toEqual(left)
      }

      end(order[0])
      end(order[1])
      added.push(runningTests.add(4, null))
      left.push(4)
      end(order[2])
      end(order[3])
      end(4)
    }

    getPermutations([0, 1, 2, 3]).forEach(test)
  })
})

/** Gives the indexes of all tests, by a search for the next one after each of them */
function getIndexes(runningTests: RunningTests): number[] {
  const indexes: number[] = []
  let runningTest = runningTests.findFirst(0)
  while (runningTest) {
    indexes.push(runningTest.index)
    runningTest = runningTests.findFirst(runningTest.index + 1)
  }
  return indexes
}

function getPermutations(items: readonly number[]): number[][] {
  return items.length === 0
    ? [[]]
    : items.flatMap(item =>
        getPermutations(items.filter(o => o !== item)).map(o => [item, ...o]),
      )
}
