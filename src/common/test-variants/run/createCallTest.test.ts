import { describe, expect, it, vi } from 'vitest'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { ClockStalled } from '../-test/helpers/ClockStalled'
import type {
  TestVariantsRunOptions,
  TestVariantsTest,
  TestVariantsTestResult,
} from '../types'
import { createCallTest } from './createCallTest'
import { createRunState } from './createRunState'

type Args = { a: number }

// The tests of createTestVariants.test.ts check everything else by whole runs
describe('createCallTest', () => {
  function create(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const clock = new ClockStalled()
    const state = createRunState()
    const abortController = new AbortControllerFast()
    const runLogger = {
      logTestError: vi.fn(),
      logError: vi.fn(),
      logDebug: vi.fn(),
    }
    const callTest = createCallTest(test, {
      ...options,
      testOptions: { abortSignal: abortController.signal, clock },
      runLogger,
      clockInternal: clock,
      state,
    })

    function call() {
      const { tests } = state
      state.tests++
      return callTest({ a: 1 }, tests)
    }

    return { clock, state, abortController, runLogger, call }
  }

  it('a test that returns anything but a number or TestIterations counts as one iteration', async () => {
    // Of these values, the type of the test allows only undefined, but a test whose result has the type any can return them
    const VALUES: unknown[] = [
      undefined,
      null,
      'text',
      true,
      [],
      {},
      { iterationsSync: 2 },
      { iterationsAsync: '2', iterationsSync: 2 },
      { iterationsAsync: 2, iterationsSync: null },
    ]
    for (const value of VALUES) {
      expect(create(() => value as TestVariantsTestResult).call()).toEqual({
        iterationsAsync: 0,
        iterationsSync: 1,
      })
      await expect(
        create(() => Promise.resolve(value as TestVariantsTestResult)).call(),
      ).resolves.toEqual({ iterationsAsync: 1, iterationsSync: 0 })
    }
  })

  it('a test that returns an object whose method then returns nothing is an async one', async () => {
    const thenable = {
      then(resolve: () => void) {
        setTimeout(resolve, 1)
      },
    } as PromiseLike<void>
    await expect(create(() => thenable).call()).resolves.toEqual({
      iterationsAsync: 1,
      iterationsSync: 0,
    })
  })

  it('the iterations come back also after an onEnd that returns a promise', async () => {
    const { call } = create(() => 3, { onEnd: () => Promise.resolve() })
    await expect(call()).resolves.toEqual({
      iterationsAsync: 0,
      iterationsSync: 3,
    })
  })

  it('maxTestDuration is the duration of the longest test, whether it passes or fails', async () => {
    let duration = 0
    let isFailing = false
    const { clock, state, call } = create(() => {
      clock.time.addValue(duration)
      if (isFailing) {
        throw new Error('error of the test')
      }
    })

    duration = 5
    void call()
    expect(state.maxTestDuration).toBe(5)
    duration = 3
    void call()
    expect(state.maxTestDuration).toBe(5)
    duration = 7
    isFailing = true
    const promise = call()
    expect(state.maxTestDuration).toBe(7)
    await expect(promise).rejects.toThrow('error of the test')
  })

  it('an error of onEnd after a test that passes is logged with the name of the callback', () => {
    const error = new Error('error of onEnd')
    const { runLogger, call } = create(() => {}, {
      onEnd() {
        throw error
      },
    })
    expect(call).toThrow(error)
    const result = { iterationsAsync: 0, iterationsSync: 1 }
    expect(runLogger.logError.mock.calls).toEqual([
      ['error in onEnd', { args: { a: 1 }, tests: 0, result }, error],
    ])
    expect(runLogger.logTestError).not.toHaveBeenCalled()
  })

  it('a callback that throws after an abort of the run gives null, and after onStart nothing else is called', async () => {
    async function getCalls(
      name: 'onStart' | 'onEnd',
      isAsync: boolean,
    ): Promise<string[]> {
      const calls: string[] = []
      const { abortController, call } = create(
        () => {
          calls.push('test')
        },
        {
          onEnd() {
            calls.push('onEnd')
          },
          [name]() {
            calls.push(name)
            abortController.abort()
            const error = new Error(`error of ${name}`)
            if (isAsync) {
              return Promise.reject(error)
            }
            throw error
          },
        },
      )
      expect(await call()).toBeNull()
      return calls
    }

    for (const isAsync of [false, true]) {
      expect(await getCalls('onStart', isAsync)).toEqual(['onStart'])
      expect(await getCalls('onEnd', isAsync)).toEqual(['test', 'onEnd'])
    }
  })

  it('each repeat in the debugger is a test of its own, and they end when the user does not stay there', async () => {
    const error = new Error('error of the test')
    const starts: number[] = []
    const { clock, state, runLogger, call } = create(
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

    await expect(call()).rejects.toBe(error)
    expect(starts).toEqual([0, 1, 2])
    expect(state.tests).toBe(3)
    expect(runLogger.logTestError.mock.calls).toEqual([[{ a: 1 }, 0, error]])
    expect(runLogger.logDebug.mock.calls).toEqual([
      ['debug iteration: 0'],
      ['debug iteration: 1'],
    ])
  })

  it('an error of a callback in a repeat in the debugger is logged, and the error of the test stays', async () => {
    const error = new Error('error of the test')
    const errorOfOnEnd = new Error('error of onEnd')
    let ends = 0
    const { clock, runLogger, call } = create(
      () => {
        // The user stays in the debugger after the first two failures
        clock.time.isStalled = ends < 2
        throw error
      },
      {
        onEnd() {
          ends++
          if (ends > 1) {
            throw errorOfOnEnd
          }
        },
      },
    )

    await expect(call()).rejects.toBe(error)
    expect(ends).toBe(3)
    expect(runLogger.logError.mock.calls).toEqual(
      [1, 2].map(tests => [
        'error in onEnd',
        { args: { a: 1 }, tests, error },
        errorOfOnEnd,
      ]),
    )
  })

  it('a repeat in the debugger has no timeout, so the user can stay at a breakpoint for any time', async () => {
    async function test(isAsync: boolean): Promise<void> {
      const error = new Error('error of the test')
      const errorsOfEnds: unknown[] = []
      const { clock, call } = create(
        (_, { abortSignal }) => {
          function run(): void {
            if (errorsOfEnds.length === 0) {
              // The user stays at the `debugger` statement after this failure
              clock.time.isStalled = true
              throw error
            }
            // In the repeat, the user stays at a breakpoint for longer than the timeout
            clock.time.addValue(1000)
            expect(abortSignal.aborted).toBe(false)
          }
          if (isAsync) {
            return Promise.resolve().then(run)
          }
          run()
          return undefined
        },
        {
          timeout: 10,
          onStart() {
            clock.time.isStalled = false
          },
          onEnd(event) {
            errorsOfEnds.push(event.error)
          },
        },
      )
      await expect(call()).rejects.toBe(error)
      expect(errorsOfEnds).toEqual([error, undefined])
    }

    await test(true)
    await test(false)
  })

  it('a repeat in the debugger calls the function timeout too, because its error can be that of the variant', async () => {
    const error = new Error('error of timeout')
    let calls = 0
    const { clock, call } = create(() => {}, {
      timeout() {
        calls++
        // The user stays in the debugger after the first failure
        clock.time.isStalled = calls === 1
        throw error
      },
    })
    await expect(call()).rejects.toBe(error)
    expect(calls).toBe(2)
  })
})
