import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance, calcPerformanceAsync } from 'rdtsc/node'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { clockReal } from '@flemist/simple-utils'
import { RunLogger } from '../log/RunLogger'
import type { TestVariantsRunOptions, TestVariantsTest } from '../types'
import { createCallTest } from './createCallTest'
import { createRunState } from './createRunState'
import { FailedTest } from './FailedTest'

type Args = { a: number }

describe('createCallTest perf', () => {
  // The time is measured in steps of a counter, and calcPerformanceAsync adds the time of an await to each measured
  // function. Each measured function runs many tests, beside which a step and an await are short
  const TESTS_COUNT = 100
  const ERROR = new Error('error')
  const CALLBACKS = { onStart() {}, onEnd() {} }

  function create(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const state = createRunState<Args>()
    return createCallTest(test, {
      ...options,
      testOptions: {
        abortSignal: new AbortControllerFast().signal,
        clock: clockReal,
      },
      runLogger: new RunLogger(
        false,
        clockReal.time,
        state,
        { mode: { mode: 'forward' }, modeIndex: 0 },
        () => {},
      ),
      clockInternal: clockReal,
      state,
    })
  }

  function createRepeatedSync(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const callTest = create(test, options)
    return () => {
      let sum = 0
      for (let i = 0; i < TESTS_COUNT; i++) {
        const result = callTest({ a: i }, i)
        if (result instanceof FailedTest) {
          sum--
        } else if ('iterationsSync' in result) {
          sum += result.iterationsSync
        }
      }
      return sum
    }
  }

  function createRepeatedAsync(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const callTest = create(test, options)
    return async () => {
      let sum = 0
      for (let i = 0; i < TESTS_COUNT; i++) {
        const result = await callTest({ a: i }, i)
        if (!(result instanceof FailedTest)) {
          sum += result.iterationsAsync
        }
      }
      return sum
    }
  }

  // Ten tests at a time, as with the option parallel
  function createRepeatedParallel(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const callTest = create(test, options)
    return async () => {
      let count = 0
      while (count < TESTS_COUNT) {
        const promises = Array.from({ length: 10 }, (_, i) =>
          callTest({ a: i }, i),
        )
        // eslint-disable-next-line @typescript-eslint/await-thenable -- These tests give promises, while the type also allows plain results
        count += (await Promise.all(promises)).length
      }
      return count
    }
  }

  function testSync() {}

  async function testAsync() {}

  // Without the time that the creation of the error takes
  function testFailing() {
    throw ERROR
  }

  it('sync tests: alone, with callbacks, with a timeout, and failing', () => {
    const result = calcPerformance({
      time: 3000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedSync(testSync),
        createRepeatedSync(testSync, CALLBACKS),
        createRepeatedSync(testSync, { timeout: 1000 }),
        createRepeatedSync(testFailing),
      ],
    })
    console.log(
      '[test][createCallTest] measured sync tests' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [50422 +/- 1854, 52601 +/- 4189, 66332 +/- 1169, 136483 +/- 4435]
    // gc.allocatedBytes.absoluteDiff: [31200 +/- 0, 43467 +/- 18347, 73595 +/- 23, 43200 +/- 0]
  })

  it('async tests: alone, with callbacks, and with a timeout, also ten at a time', async () => {
    const result = await calcPerformanceAsync({
      time: 3000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedAsync(testAsync),
        createRepeatedAsync(testAsync, CALLBACKS),
        createRepeatedAsync(testAsync, { timeout: 1000 }),
        createRepeatedParallel(testAsync, { timeout: 1000 }),
      ],
    })
    console.log(
      '[test][createCallTest] measured async tests' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [88037 +/- 1231, 85427 +/- 3020, 346282 +/- 17297, 244270 +/- 10061]
    // gc.allocatedBytes.absoluteDiff: [75368 +/- 0, 75368 +/- 0, 244168 +/- 0, 221608 +/- 0]
  })
})
