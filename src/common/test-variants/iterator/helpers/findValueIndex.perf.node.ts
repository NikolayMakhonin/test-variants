import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance } from 'rdtsc/node'
import { findValueIndex } from './findValueIndex'

type Input<T> = {
  values: readonly T[]
  value: T
  equals?: (a: T, b: T) => boolean
}

type Item = { id: number }

describe('findValueIndex perf', () => {
  // Each call gets other values, as each arg of a test has values of its own
  const INPUTS_COUNT = 16
  const VALUES_COUNT = 8
  const INPUTS_NUMBER_LAST: Input<number>[] = []
  const INPUTS_OBJECT_MISSING: Input<Item>[] = []
  const INPUTS_EQUALS_LAST: Input<Item>[] = []
  function equalItems(a: Item, b: Item) {
    return a.id === b.id
  }
  for (let i = 0; i < INPUTS_COUNT; i++) {
    const values: number[] = []
    for (let j = 0; j < VALUES_COUNT; j++) {
      values.push(i * VALUES_COUNT + j)
    }
    const value = values[VALUES_COUNT - 1]
    INPUTS_NUMBER_LAST.push({ values, value })
    INPUTS_OBJECT_MISSING.push({
      values: values.map(id => ({ id })),
      value: { id: value },
    })
    INPUTS_EQUALS_LAST.push({
      values: values.map(id => ({ id })),
      value: { id: value },
      equals: equalItems,
    })
  }
  // The time is measured in steps of a counter. Each measured function makes many calls, so that it lasts many steps
  const CALLS_COUNT = 100

  function createRepeatedCall<T>(inputs: Input<T>[]) {
    // Vitest turns an import into a getter that every call reads, while the bundle calls the function directly
    const target = findValueIndex
    return () => {
      let sum = 0
      for (let i = 0; i < CALLS_COUNT; i++) {
        const { values, value, equals } = inputs[i % INPUTS_COUNT]
        sum += target(values, value, equals)
      }
      return sum
    }
  }

  it('the last of 8 numbers, an object that 8 objects do not hold, and the last of 8 objects by equals', () => {
    const result = calcPerformance({
      time: 5000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedCall(INPUTS_NUMBER_LAST),
        createRepeatedCall(INPUTS_OBJECT_MISSING),
        createRepeatedCall(INPUTS_EQUALS_LAST),
      ],
    })
    console.log(
      '[test][findValueIndex] measured every path' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [10440 +/- 4157, 12204 +/- 5063, 7155 +/- 2964]
    // gc.allocatedBytes.absoluteDiff: [0 +/- 0, 0 +/- 0, 0 +/- 0]
    // The intervals are wide, because other programs slowed each process down by another degree. The relations between
    // the three numbers differed by at most 2% from process to process
  })
})
