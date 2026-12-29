import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance, calcPerformanceAsync } from 'rdtsc/node'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { clockReal } from '@flemist/simple-utils'
import { RunLogger } from '../log/RunLogger'
import type { TestVariantsRunOptions, TestVariantsTest } from '../types'
import { createCallTest } from './createCallTest'
import { createRunState } from './createRunState'

type Args = { a: number }

describe('createCallTest perf', () => {
  // The time is measured in steps of a counter, and calcPerformanceAsync adds the time of an await to each measured
  // function. Each measured function runs many tests, beside which a step and an await are short
  const TESTS_COUNT = 100
  const ERROR = new Error('error')
  const CALLBACKS = { onStart() {}, onEnd() {}, onError() {} }

  function create(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const state = createRunState()
    return createCallTest(test, {
      ...options,
      testOptions: {
        abortSignal: new AbortControllerFast().signal,
        clock: clockReal,
      },
      runLogger: new RunLogger(false, clockReal.time, state, {
        mode: { mode: 'forward' },
        modeIndex: 0,
      }),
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
        if (result && 'iterationsSync' in result) {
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
        if (result) {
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

  // The handling of an error, without the time that the creation of the error takes
  function createRepeatedFail(options?: TestVariantsRunOptions<Args>) {
    const callTest = create(() => {
      throw ERROR
    }, options)
    return () => {
      let count = 0
      for (let i = 0; i < TESTS_COUNT; i++) {
        try {
          void callTest({ a: i }, i)
        } catch (error) {
          if (error === ERROR) {
            count++
          }
        }
      }
      return count
    }
  }

  function testSync() {}

  async function testAsync() {}

  it('sync tests: alone, with callbacks, with a timeout, and failing', () => {
    const result = calcPerformance({
      time: 3000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRepeatedSync(testSync),
        createRepeatedSync(testSync, CALLBACKS),
        createRepeatedSync(testSync, { timeout: 1000 }),
        createRepeatedFail({ pauseDebuggerOnError: false }),
        createRepeatedFail({ ...CALLBACKS, pauseDebuggerOnError: false }),
      ],
    })
    console.log(
      '[test][createCallTest] measured sync tests' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [47656 +/- 239, 58773 +/- 3436, 58610 +/- 1357, 414358 +/- 13597, 1025097 +/- 22393]
    // gc.allocatedBytes.absoluteDiff: [42805 +/- 140, 51707 +/- 61, 85600 +/- 0, 61600 +/- 0, 75200 +/- 0]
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
    // cycles.absoluteDiff: [80419 +/- 3801, 95744 +/- 3834, 306959 +/- 8848, 237550 +/- 19224]
    // gc.allocatedBytes.absoluteDiff: [81768 +/- 0, 90568 +/- 0, 245496 +/- 4115, 226403 +/- 23]
  })
})
