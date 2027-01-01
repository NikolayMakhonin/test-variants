import { describe, expect, it } from 'vitest'
import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  ClockMock,
  type ClockTimeMock,
  type PromiseLikeOrValue,
  TIMEOUT_MAXIMUM,
  TimeoutError,
  waitMicrotasks,
} from '@flemist/simple-utils'
import { callWithTimeout, InterruptedCall } from './callWithTimeout'

describe('callWithTimeout', () => {
  const ERROR = new Error('error of func')

  // The timeout counts from timeBefore milliseconds before the call
  function createCall<Result>(
    getResult: (clockTime: ClockTimeMock) => PromiseLikeOrValue<Result>,
    timeout = 10,
    timeBefore = 0,
  ) {
    const clockTime = new ClockMock().time
    const timeStart = clockTime.value()
    clockTime.addValue(timeBefore)
    const abortController = new AbortControllerFast()
    let signal!: IAbortSignalFast
    const result = callWithTimeout(
      abortSignal => {
        signal = abortSignal
        return getResult(clockTime)
      },
      abortController.signal,
      timeout,
      timeStart,
      clockTime,
    )
    return { clockTime, abortController, signal, result }
  }

  function waitForever() {
    return new Promise<never>(() => {})
  }

  function waitTime(clockTime: ClockTimeMock, time: number): Promise<void> {
    return new Promise(resolve => {
      clockTime.setTimeout(resolve, time)
    })
  }

  /** Whether the promise has ended by now */
  async function hasEnded(promise: unknown): Promise<boolean> {
    let isPending = false
    await Promise.race([
      promise,
      waitMicrotasks().then(() => {
        isPending = true
      }),
    ])
    return !isPending
  }

  /** Waits for a result that has to be an InterruptedCall */
  async function getInterruptedCall(result: unknown): Promise<InterruptedCall> {
    const call = await result
    expect(call).toBeInstanceOf(InterruptedCall)
    return call as InterruptedCall
  }

  it('a result that is no promise comes back as it is, and starts no timer', () => {
    const { clockTime, result } = createCall(() => 'result')
    expect(result).toBe('result')
    expect(clockTime.queueSize).toBe(0)
  })

  it('an error that func throws goes on to the caller', () => {
    expect(() =>
      createCall(() => {
        throw ERROR
      }),
    ).toThrow(ERROR)
  })

  it('a promise that ends in time gives its value or its error, and leaves no timer', async () => {
    const resolved = createCall(() => Promise.resolve('result'))
    expect(resolved.clockTime.queueSize).toBe(1)
    await expect(resolved.result).resolves.toBe('result')
    expect(resolved.clockTime.queueSize).toBe(0)

    const rejected = createCall(() => Promise.reject(ERROR))
    await expect(rejected.result).rejects.toBe(ERROR)
    expect(rejected.clockTime.queueSize).toBe(0)
  })

  it('an object whose method then returns nothing counts as a promise', async () => {
    const thenable = {
      then(resolve: (value: string) => void) {
        resolve('result')
      },
    } as PromiseLike<string>
    await expect(createCall(() => thenable).result).resolves.toBe('result')
  })

  it('1 ms after the timeout, the wait ends with an InterruptedCall, by which the caller can abort the signal', async () => {
    const { clockTime, signal, result } = createCall(waitForever)
    clockTime.addValue(10)
    expect(await hasEnded(result)).toBe(false)
    clockTime.addValue(1)
    const { error, abortController } = await getInterruptedCall(result)
    expect(error).toBeInstanceOf(TimeoutError)
    expect(error.message).toBe('[test-variants] test timeout 10ms exceeded')
    expect(signal.aborted).toBe(false)
    abortController.abort(error)
    expect(signal.reason).toBe(error)
  })

  it('the timeout counts from timeStart, and the time that is left is rounded up', async () => {
    // 10 - 5.25 = 4.75 ms are left, so the timer gets 5 + 1 ms
    const { clockTime, result } = createCall(waitForever, 10, 5.25)
    clockTime.addValue(5.75)
    expect(await hasEnded(result)).toBe(false)
    clockTime.addValue(0.25)
    await getInterruptedCall(result)
  })

  it('a timeout of Infinity ends the wait after the longest time that a timer can take, 24.8 days', async () => {
    // A platform runs a timer with a longer time at once, and this clock throws for it
    const { clockTime, result } = createCall(waitForever, Infinity)
    clockTime.addValue(TIMEOUT_MAXIMUM - 1)
    expect(await hasEnded(result)).toBe(false)
    clockTime.addValue(1)
    await getInterruptedCall(result)
  })

  it('the promise `ended` of an interrupted call resolves at the end of the call, but at the latest after the timeout once more', async () => {
    // The first call ends 5 ms after its interruption, and the second one never
    for (const [func, time] of [
      [(clockTime: ClockTimeMock) => waitTime(clockTime, 16), 5],
      [waitForever, 10],
    ] as const) {
      const { clockTime, result } = createCall(func)
      clockTime.addValue(11)
      const { ended } = await getInterruptedCall(result)
      clockTime.addValue(time - 1)
      expect(await hasEnded(ended)).toBe(false)
      clockTime.addValue(1)
      expect(await hasEnded(ended)).toBe(true)
      expect(clockTime.queueSize).toBe(0)
    }
  })

  it('the promise `ended` rejects with an error of the call, but not with the reason of the abort of its signal', async () => {
    const failed = createCall(clockTime =>
      waitTime(clockTime, 16).then(() => {
        throw ERROR
      }),
    )
    failed.clockTime.addValue(11)
    const { ended } = await getInterruptedCall(failed.result)
    failed.clockTime.addValue(5)
    // The caller can come to it later, and until then, the rejection should not count as one that nobody handles
    await waitMicrotasks()
    await expect(ended).rejects.toBe(ERROR)

    // The signal aborts by the timeout, or by the abort of the run before it
    for (const isAbortedBefore of [false, true]) {
      const { clockTime, abortController, signal, result } = createCall(time =>
        waitTime(time, 16).then(() => {
          throw signal.reason
        }),
      )
      if (isAbortedBefore) {
        abortController.abort(new Error('reason of the abort'))
      }
      clockTime.addValue(11)
      const call = await getInterruptedCall(result)
      call.abortController.abort(call.error)
      clockTime.addValue(5)
      await expect(call.ended).resolves.toBeUndefined()
    }
  })

  it('an abort of abortSignal aborts the signal of func, but the wait goes on', async () => {
    const { clockTime, abortController, signal, result } = createCall(
      time =>
        new Promise(resolve => {
          time.setTimeout(() => {
            resolve('result')
          }, 5)
        }),
    )
    abortController.abort(ERROR)
    expect(signal.reason).toBe(ERROR)
    clockTime.addValue(5)
    await expect(result).resolves.toBe('result')
  })
})
