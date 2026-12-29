import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance } from 'rdtsc/node'
import { clockReal } from '@flemist/simple-utils'
import type { LimitArgOnError, ModeType } from '../types'
import { VariantsIterator } from './VariantsIterator'
import type { TestVariantsTemplates } from './types'

type Args = Record<string, number>

describe('VariantsIterator perf', () => {
  // The time is measured in steps of a counter. Each measured function takes many variants, so that it lasts many steps
  const VARIANTS_COUNT = 100
  const VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  const VALUES_ODD = [1, 3, 5, 7, 9]

  const ARRAYS: TestVariantsTemplates<Args> = {
    a: VALUES,
    b: VALUES,
    c: VALUES,
  }
  const FUNCS: TestVariantsTemplates<Args> = {
    a: VALUES,
    b: ({ a }) => (a % 2 === 0 ? VALUES : VALUES_ODD),
    c: ({ a, b }) => (a === b ? VALUES_ODD : VALUES),
  }
  const ARGS_10 = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [`arg${i}`, [0, 1]]),
  )

  // Goes on without an end: after a cycle of the mode, its next turn begins
  function createRepeatedNext(
    mode: ModeType,
    templates: TestVariantsTemplates<Args>,
    limitArgs?: Args,
    limitArgOnError?: LimitArgOnError,
  ) {
    const iterator = new VariantsIterator({
      templates,
      iterationModes: [{ mode }],
      cycles: Infinity,
      limitArgOnError,
      clockInternal: clockReal,
    })
    if (limitArgs) {
      iterator.addError({ args: limitArgs, error: null, tests: 0 })
    }
    const argName = Object.keys(templates)[0]
    return () => {
      let sum = 0
      for (let i = 0; i < VARIANTS_COUNT; i++) {
        let args = iterator.next()
        if (args == null) {
          iterator.nextMode()
          args = iterator.next()
        }
        sum += args![argName]
      }
      return sum
    }
  }

  it('next in every mode, with arrays, template functions, a limit, and many args', () => {
    const limitArgs = { a: 8, b: 8, c: 8 }
    const result = calcPerformance({
      time: 5000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedNext('forward', ARRAYS),
        createRepeatedNext('backward', ARRAYS),
        createRepeatedNext('random', ARRAYS),
        createRepeatedNext('forward', FUNCS),
        createRepeatedNext('backward', FUNCS),
        createRepeatedNext('random', FUNCS),
        // After an error that findBestError has found
        createRepeatedNext('forward', ARRAYS, limitArgs),
        createRepeatedNext('backward', ARRAYS, limitArgs),
        createRepeatedNext('random', ARRAYS, limitArgs, () => true),
        createRepeatedNext('forward', ARGS_10),
        createRepeatedNext('random', ARGS_10),
      ],
    })
    console.log(
      '[test][VariantsIterator] measured next in every mode' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [21779 +/- 450, 22031 +/- 341, 61346 +/- 1251, 22391 +/- 1311, 22670 +/- 1068,
    // 66719 +/- 6190, 27998 +/- 311, 28340 +/- 9005, 80111 +/- 31309, 41718 +/- 204, 204654 +/- 5184]
    // gc.allocatedBytes.absoluteDiff: [5600 +/- 0, 5600 +/- 0, 10400 +/- 0, 5600 +/- 0, 5600 +/- 0, 10400 +/- 0,
    // 5600 +/- 0, 5600 +/- 0, 10400 +/- 0, 12000 +/- 0, 28000 +/- 0]
  })
})
