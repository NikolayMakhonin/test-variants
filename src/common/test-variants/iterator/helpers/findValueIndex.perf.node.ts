import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance } from 'rdtsc/node'
import type { Equals } from '../../types'
import { findValueIndex } from './findValueIndex'

type Input = {
  values: readonly unknown[]
  value: unknown
  equals?: Equals
}

class Item {
  readonly id: number
  constructor(id: number) {
    this.id = id
  }
}

describe('findValueIndex perf', () => {
  // Each call gets other values, as each arg of a test has values of its own
  const INPUTS_COUNT = 16
  const VALUES_COUNT = 8
  const INPUTS_NUMBER_LAST: Input[] = []
  const INPUTS_PLAIN_LAST: Input[] = []
  const INPUTS_EQUALS_LAST: Input[] = []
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
    INPUTS_PLAIN_LAST.push({
      values: values.map(id => ({ id })),
      value: { id: value },
    })
    // The object of a class comes as a plain one from a file
    INPUTS_EQUALS_LAST.push({
      values: values.map(id => new Item(id)),
      value: { id: value },
      equals: equalItems,
    })
  }
  // The time is measured in steps of a counter. Each measured function makes many calls, so that it lasts many steps
  const CALLS_COUNT = 100

  function createRepeatedCall(inputs: Input[]) {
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

  it('the last of 8 numbers, of 8 plain objects by their content, and of 8 objects of a class by equals', () => {
    const result = calcPerformance({
      time: 5000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedCall(INPUTS_NUMBER_LAST),
        createRepeatedCall(INPUTS_PLAIN_LAST),
        createRepeatedCall(INPUTS_EQUALS_LAST),
      ],
    })
    console.log(
      '[test][findValueIndex] measured every path' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [41393 +/- 740, 211760 +/- 4482, 296982 +/- 15199]
    // gc.allocatedBytes.absoluteDiff: [10400 +/- 0, 106400 +/- 0, 16000 +/- 0]
  })
})
