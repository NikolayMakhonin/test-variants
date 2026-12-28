import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformance, calcPerformanceAsync } from 'rdtsc/node'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { clockReal } from '@flemist/simple-utils'
import { createTestRun } from './createTestRun'
import { resolveLogOptions } from './log/logOptions'
import { createRunState } from './run/createRunState'
import type { TestVariantsRunOptions, TestVariantsTest } from './types'

type Args = { a: number }

describe('createTestRun perf', () => {
  // The time is measured in steps of a counter, and calcPerformanceAsync adds the time of an await to each measured
  // function. Each measured function runs many tests, beside which a step and an await are short
  const TESTS_COUNT = 100
  const ERROR = new Error('error')
  const CALLBACKS = { onStart() {}, onEnd() {}, onError() {} }

  function createRun(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    return createTestRun(test, {
      ...options,
      logOptions: resolveLogOptions(false),
      clockInternal: clockReal,
      state: createRunState(),
    })
  }

  const testOptions = {
    abortSignal: new AbortControllerFast().signal,
    clock: clockReal,
  }

  function createRepeatedSync(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const run = createRun(test, options)
    return () => {
      let sum = 0
      for (let i = 0; i < TESTS_COUNT; i++) {
        const result = run({ a: i }, i, testOptions)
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
    const run = createRun(test, options)
    return async () => {
      let sum = 0
      for (let i = 0; i < TESTS_COUNT; i++) {
        const result = await run({ a: i }, i, testOptions)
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
    const run = createRun(test, options)
    return async () => {
      let count = 0
      while (count < TESTS_COUNT) {
        const promises = Array.from({ length: 10 }, (_, i) =>
          run({ a: i }, i, testOptions),
        )
        // eslint-disable-next-line @typescript-eslint/await-thenable -- These tests give promises, while the type also allows plain results
        count += (await Promise.all(promises)).length
      }
      return count
    }
  }

  // The handling of an error, without the time that the creation of the error takes
  function createRepeatedFail(options?: TestVariantsRunOptions<Args>) {
    const run = createRun(() => {
      throw ERROR
    }, options)
    return () => {
      let count = 0
      for (let i = 0; i < TESTS_COUNT; i++) {
        try {
          void run({ a: i }, i, testOptions)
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
      '[test][createTestRun] measured sync tests' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [48140 +/- 174, 58782 +/- 1385, 59715 +/- 253, 403079 +/- 560, 1034222 +/- 44867]
    // gc.allocatedBytes.absoluteDiff: [44368 +/- 40, 53339 +/- 83, 97600 +/- 0, 64000 +/- 0, 77600 +/- 0]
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
      '[test][createTestRun] measured async tests' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval:
    // cycles.absoluteDiff: [79684 +/- 2535, 96210 +/- 1902, 308167 +/- 15121, 245923 +/- 24450]
    // gc.allocatedBytes.absoluteDiff: [87376 +/- 0, 98043 +/- 8032, 251376 +/- 3442, 227208 +/- 0]
  })
})
