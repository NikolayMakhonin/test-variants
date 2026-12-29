import { describe, expect, it, vi } from 'vitest'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { ClockStalled } from './-test/helpers/ClockStalled'
import { createTestRun } from './createTestRun'
import { createRunState } from './run/createRunState'
import type {
  TestVariantsRunOptions,
  TestVariantsTest,
  TestVariantsTestResult,
} from './types'

type Args = { a: number }

// The tests of createTestVariants.test.ts check everything else by whole runs
describe('createTestRun', () => {
  function create(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const clock = new ClockStalled()
    const state = createRunState()
    const runLogger = {
      logTestError: vi.fn(),
      logError: vi.fn(),
      logDebug: vi.fn(),
    }
    const testRun = createTestRun(test, {
      ...options,
      testOptions: { abortSignal: new AbortControllerFast().signal, clock },
      runLogger,
      clockInternal: clock,
      state,
    })

    function run() {
      const { tests } = state
      state.tests++
      return testRun({ a: 1 }, tests)
    }

    return { clock, state, runLogger, run }
  }

  it('a test that returns null, a text, or a boolean counts as one iteration', async () => {
    // The type of the test allows none of these values, but a test whose result has the type any can return them
    for (const value of [undefined, null, 'text', true]) {
      expect(create(() => value as TestVariantsTestResult).run()).toEqual({
        iterationsAsync: 0,
        iterationsSync: 1,
      })
      await expect(
        create(() => Promise.resolve(value as TestVariantsTestResult)).run(),
      ).resolves.toEqual({ iterationsAsync: 1, iterationsSync: 0 })
    }
  })

  it('a test that returns an object whose method then returns nothing is an async one', async () => {
    const thenable = {
      then(resolve: () => void) {
        setTimeout(resolve, 1)
      },
    } as PromiseLike<void>
    await expect(create(() => thenable).run()).resolves.toEqual({
      iterationsAsync: 1,
      iterationsSync: 0,
    })
  })

  it('the iterations come back also after an onEnd that returns a promise', async () => {
    const { run } = create(() => 3, { onEnd: () => Promise.resolve() })
    await expect(run()).resolves.toEqual({
      iterationsAsync: 0,
      iterationsSync: 3,
    })
  })

  it('maxTestDuration is the duration of the longest test, whether it passes or fails', () => {
    let duration = 0
    let isFailing = false
    const { clock, state, run } = create(() => {
      clock.time.addValue(duration)
      if (isFailing) {
        throw new Error('error of the test')
      }
    })

    duration = 5
    void run()
    expect(state.maxTestDuration).toBe(5)
    duration = 3
    void run()
    expect(state.maxTestDuration).toBe(5)
    duration = 7
    isFailing = true
    expect(run).toThrow('error of the test')
    expect(state.maxTestDuration).toBe(7)
  })

  it('an error of onEnd after a test that passes is logged with the name of the callback', () => {
    const error = new Error('error of onEnd')
    const { runLogger, run } = create(() => {}, {
      onEnd() {
        throw error
      },
    })
    expect(run).toThrow(error)
    const result = { iterationsAsync: 0, iterationsSync: 1 }
    expect(runLogger.logError.mock.calls).toEqual([
      ['error in onEnd', { args: { a: 1 }, tests: 0, result }, error],
    ])
    expect(runLogger.logTestError).not.toHaveBeenCalled()
  })

  it('each repeat in the debugger is a test of its own, and they end when the user does not stay there', async () => {
    const error = new Error('error of the test')
    const starts: number[] = []
    const { clock, state, runLogger, run } = create(
      () => {
        // The user stays in the debugger after the first two failures
        clock.time.isStalled = starts.length <= 2
        throw error
      },
      {
        onStart({ tests }) {
          starts.push(tests)
        },
      },
    )

    await expect(run()).rejects.toBe(error)
    expect(starts).toEqual([0, 1, 2])
    expect(state.tests).toBe(3)
    expect(runLogger.logTestError.mock.calls).toEqual([[{ a: 1 }, 0, error]])
    expect(runLogger.logDebug.mock.calls).toEqual([
      ['debug iteration: 0'],
      ['debug iteration: 1'],
    ])
  })
})
