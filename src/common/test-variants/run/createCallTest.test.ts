import { describe, expect, it, vi } from 'vitest'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { ClockMock, TimeoutError } from '@flemist/simple-utils'
import type {
  TestVariantsRunOptions,
  TestVariantsTest,
  TestVariantsTestResult,
} from '../types'
import { InterruptedCall } from './callWithTimeout'
import { createCallTest } from './createCallTest'
import { createRunState } from './createRunState'
import { FailedTest } from './FailedTest'

type Args = { a: number }

// The tests of createTestVariants.test.ts check everything else by whole runs
describe('createCallTest', () => {
  function create(
    test: TestVariantsTest<Args>,
    options?: TestVariantsRunOptions<Args>,
  ) {
    const clock = new ClockMock()
    const state = createRunState<Args>()
    const abortController = new AbortControllerFast()
    const callTest = createCallTest(test, {
      ...options,
      testOptions: { abortSignal: abortController.signal, clock },
      runLogger: { logError: vi.fn(), format: JSON.stringify },
      clockInternal: clock,
      state,
    })

    function call(isRepeat?: boolean) {
      return callTest({ a: 1 }, TEST_INDEX, isRepeat)
    }

    return { clock, state, abortController, call }
  }

  const TEST_INDEX = 5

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

  it('maxTestDuration is the duration of the longest test, whether it passes or fails', () => {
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
    void call()
    expect(state.maxTestDuration).toBe(7)
  })

  const ERROR = new Error('error')

  /** Waits for a result that has to be a failure */
  async function getFailedTest(result: unknown): Promise<FailedTest<Args>> {
    const failedTest = await result
    expect(failedTest).toBeInstanceOf(FailedTest)
    return failedTest as FailedTest<Args>
  }

  /** Throws the error, or gives a promise that rejects with it */
  function fail(isAsync: boolean): Promise<never> {
    if (isAsync) {
      return Promise.reject(ERROR)
    }
    throw ERROR
  }

  it('a test that fails gives a failure with the error, the args, and the index, and the state knows it from this moment on', async () => {
    for (const isAsync of [false, true]) {
      const { state, call } = create(() => fail(isAsync))
      const failedTest = await getFailedTest(call())
      expect(failedTest).toMatchObject({
        error: ERROR,
        args: { a: 1 },
        testIndex: TEST_INDEX,
        isReported: true,
        failedCallback: null,
        interruptedCall: null,
      })
      expect(state.failedTests).toEqual(new Set([TEST_INDEX]))
      expect(state.bestFailedTest).toBe(failedTest)
      // The first failure stays, until a better error replaces it
      await call()
      expect(state.bestFailedTest).toBe(failedTest)
    }
  })

  it('a callback that throws gives a failure with its name and its event, and after onStart the test does not run', async () => {
    const event = { args: { a: 1 }, testIndex: TEST_INDEX }
    const result = { iterationsAsync: 0, iterationsSync: 1 }

    for (const isAsync of [false, true]) {
      const test = vi.fn()
      const onStart = create(test, { onStart: () => fail(isAsync) })
      expect(await getFailedTest(onStart.call())).toMatchObject({
        error: ERROR,
        isReported: true,
        failedCallback: { name: 'onStart', event },
      })
      expect(test).not.toHaveBeenCalled()

      const onEnd = create(test, { onEnd: () => fail(isAsync) })
      expect(await getFailedTest(onEnd.call())).toMatchObject({
        error: ERROR,
        isReported: true,
        failedCallback: { name: 'onEnd', event: { ...event, result } },
      })
      expect(test).toHaveBeenCalledTimes(1)
    }
  })

  it('a test that its timeout interrupts gives a failure with its call, which can still run', async () => {
    const { clock, call } = create(() => new Promise(() => {}), { timeout: 10 })
    const promise = call()
    clock.time.addValue(11)
    const { error, interruptedCall } = await getFailedTest(promise)
    expect(error).toBeInstanceOf(TimeoutError)
    expect(interruptedCall).toBeInstanceOf(InterruptedCall)
    expect(interruptedCall?.error).toBe(error)
  })

  it('a failure is not reported if the run has been aborted before, or if the test is a repeat in the debugger', async () => {
    const { state, call } = create(() => fail(false))
    expect(await getFailedTest(call(true))).toMatchObject({
      error: ERROR,
      isReported: false,
    })
    expect(state.bestFailedTest).toBeNull()

    async function checkAbort(
      name: 'test' | 'onStart' | 'onEnd',
      isAsync: boolean,
    ): Promise<void> {
      const run = create(
        name === 'test' ? failAfterAbort : () => {},
        name === 'test' ? {} : { [name]: failAfterAbort },
      )

      function failAfterAbort(): Promise<never> {
        run.abortController.abort()
        return fail(isAsync)
      }

      expect(await getFailedTest(run.call())).toMatchObject({
        error: ERROR,
        isReported: false,
      })
      expect(run.state.bestFailedTest).toBeNull()
    }

    for (const name of ['test', 'onStart', 'onEnd'] as const) {
      await checkAbort(name, false)
      await checkAbort(name, true)
    }
  })
})
