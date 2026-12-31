import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance } from 'rdtsc/node'
import { clockReal } from '@flemist/simple-utils'
import type { ModeType } from '../types'
import { VariantsIterator } from './VariantsIterator'
import type { TemplateVariant, TestVariantsTemplates } from './types'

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

  // Goes on without an end: after a cycle of the mode, its next turn begins. limitArgOnError is no function here, because
  // a function gets a new object at each call, and how often the variants ask it differs from run to run, while
  // calcPerformance needs the same allocations in each run
  function createRepeatedNext(
    mode: ModeType,
    templates: TestVariantsTemplates<Args>,
    failedVariant?: TemplateVariant<Args>,
    limitArgOnError?: boolean,
  ) {
    const iterator = new VariantsIterator({
      templates,
      iterationModes: [{ mode }],
      cycles: Infinity,
      limitArgOnError,
      clockInternal: clockReal,
    })
    if (failedVariant) {
      const { args, indexes } = failedVariant
      iterator.addError({ args, error: null, tests: 0 }, indexes)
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
    const failedVariant = { args: { a: 8, b: 8, c: 8 }, indexes: [8, 8, 8] }
    // With these values, b and c come from VALUES
    const failedVariantOfFuncs = {
      args: { a: 8, b: 7, c: 7 },
      indexes: [8, 7, 7],
    }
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
        createRepeatedNext('forward', ARRAYS, failedVariant),
        createRepeatedNext('backward', ARRAYS, failedVariant),
        createRepeatedNext('random', ARRAYS, failedVariant, true),
        createRepeatedNext('forward', ARGS_10),
        createRepeatedNext('random', ARGS_10),
        // After an error, in lists of template functions. VALUES is the list of the failed variant itself, and VALUES_ODD has
        // another length, so the limit compares no values
        createRepeatedNext('forward', FUNCS, failedVariantOfFuncs, true),
        createRepeatedNext('random', FUNCS, failedVariantOfFuncs, true),
        // The limit compares each new list with that of the failed variant, but not without limitArgOnError
        createRepeatedNext('random', FUNCS_NEW_LISTS, failedVariant, true),
        createRepeatedNext('random', FUNCS_NEW_LISTS, failedVariant),
      ],
    })
    console.log(
      '[test][VariantsIterator] measured next in every mode' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [17106 +/- 440, 17106 +/- 234, 49864 +/- 4294, 17574 +/- 604, 17592 +/- 341, 53752 +/- 4910,
    // 18195 +/- 1006, 17727 +/- 190, 57676 +/- 4880, 31179 +/- 2012, 163507 +/- 3900, 19284 +/- 1363, 60385 +/- 6869,
    // 72640 +/- 7521, 63406 +/- 4528]
    // gc.allocatedBytes.absoluteDiff: [5600 +/- 0, 5600 +/- 0, 10400 +/- 0, 5600 +/- 0, 5600 +/- 0, 10400 +/- 0,
    // 5600 +/- 0, 5600 +/- 0, 10400 +/- 0, 12000 +/- 0, 28000 +/- 0, 5600 +/- 0, 10400 +/- 0, 16800 +/- 0, 16800 +/- 0]
  })
})
