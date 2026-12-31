import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance } from 'rdtsc/node'
import { clockReal } from '@flemist/simple-utils'
import type { ModeType } from '../types'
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
  // The functions make their lists anew at each call, always with the same values
  const FUNCS_NEW_LISTS: TestVariantsTemplates<Args> = {
    a: VALUES,
    b: () => [...VALUES],
    c: () => [...VALUES],
  }
  const ARGS_10 = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [`arg${i}`, [0, 1]]),
  )

  // The option limitArgOnError is no function here, because a function gets a new object at each call, and how often the
  // variants ask it differs from run to run, while calcPerformance needs the same allocations in each run
  function createIterator(
    mode: ModeType,
    templates: TestVariantsTemplates<Args>,
    failedIndexes?: readonly number[],
    limitArgOnError?: boolean,
  ) {
    const iterator = new VariantsIterator({
      templates,
      iterationModes: [{ mode }],
      cycles: Infinity,
      limitArgOnError,
      clockInternal: clockReal,
    })
    if (failedIndexes) {
      // Each value of a failed variant below is its own index
      const args = Object.fromEntries(
        Object.keys(templates).map((name, i) => [name, failedIndexes[i]]),
      )
      iterator.addError({ args, indexes: failedIndexes })
    }
    return iterator
  }

  type IteratorArgs = Parameters<typeof createIterator>

  // Goes on without an end: after a cycle of the mode, its next turn begins
  function createRepeatedNext(...args: IteratorArgs) {
    const iterator = createIterator(...args)
    const argName = Object.keys(args[1])[0]
    return () => {
      let sum = 0
      for (let i = 0; i < VARIANTS_COUNT; i++) {
        let variantArgs = iterator.next()
        if (variantArgs == null) {
          iterator.nextMode()
          variantArgs = iterator.next()
        }
        sum += variantArgs![argName]
      }
      return sum
    }
  }

  // Goes through a whole cycle of the mode. Each call of a template function makes a new object, and the modes forward and
  // backward call the functions more often at one place of a cycle than at another, so only whole cycles always make the
  // same allocations
  function createCycle(...args: IteratorArgs) {
    const iterator = createIterator(...args)
    const argName = Object.keys(args[1])[0]
    return () => {
      let sum = 0
      let variantArgs = iterator.next()
      while (variantArgs) {
        sum += variantArgs[argName]
        variantArgs = iterator.next()
      }
      iterator.nextMode()
      return sum
    }
  }

  it('next in every mode, with arrays, template functions, a limit, and many args', () => {
    const failedIndexes = [8, 8, 8]
    // For the variant a=8 b=7 c=7, in which b and c come from VALUES
    const failedIndexesOfFuncs = [8, 7, 7]
    const result = calcPerformance({
      time: 5000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedNext('forward', ARRAYS),
        createRepeatedNext('backward', ARRAYS),
        createRepeatedNext('random', ARRAYS),
        // Cycles of 700 variants
        createCycle('forward', FUNCS),
        createCycle('backward', FUNCS),
        createRepeatedNext('random', FUNCS),
        // After an error that findBestError has found
        createRepeatedNext('forward', ARRAYS, failedIndexes),
        createRepeatedNext('backward', ARRAYS, failedIndexes),
        createRepeatedNext('random', ARRAYS, failedIndexes, true),
        createRepeatedNext('forward', ARGS_10),
        createRepeatedNext('random', ARGS_10),
        // After an error, in lists of template functions. VALUES is the list of the failed variant itself, and VALUES_ODD has
        // another length, so the limit compares no values. It leaves 455 variants to a cycle
        createCycle('forward', FUNCS, failedIndexesOfFuncs, true),
        createRepeatedNext('random', FUNCS, failedIndexesOfFuncs, true),
        // The limit compares each new list with that of the failed variant, but not without limitArgOnError
        createRepeatedNext('random', FUNCS_NEW_LISTS, failedIndexes, true),
        createRepeatedNext('random', FUNCS_NEW_LISTS, failedIndexes),
      ],
    })
    console.log(
      '[test][VariantsIterator] measured next in every mode' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [18204 +/- 1863, 17214 +/- 108, 50618 +/- 4480, 125707 +/- 1764, 127183 +/- 1864,
    // 80061 +/- 10195, 18870 +/- 1201, 18249 +/- 429, 59069 +/- 6431, 32361 +/- 6213, 165056 +/- 5848, 94675 +/- 3897,
    // 88170 +/- 15758, 165218 +/- 8042, 89294 +/- 12237]
    // gc.allocatedBytes.absoluteDiff: [5600 +/- 0, 5600 +/- 0, 10400 +/- 0, 43976 +/- 0, 43976 +/- 0, 21600 +/- 0,
    // 5600 +/- 0, 5600 +/- 0, 10400 +/- 0, 12000 +/- 0, 28000 +/- 0, 29360 +/- 0, 21600 +/- 0, 28000 +/- 0, 28000 +/- 0]
    // The last but one is the limit that compares each new list. Here it takes almost twice as long as the last one, which
    // has no limit, because each call of the comparison reads the getters that vitest makes of its imports. In a bundle,
    // the limit adds 2 to 3% to a random move with a list of 20 values
  })
})
