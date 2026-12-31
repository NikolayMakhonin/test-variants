import { describe, expect, it, vi } from 'vitest'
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
} from '@flemist/simple-utils'
import { callWithTimeout } from './callWithTimeout'

describe('callWithTimeout', () => {
  const ERROR = new Error('error of func')

  // The timeout counts from timeBefore milliseconds before the call
  function createCall<Result>(
    getResult: (clockTime: ClockTimeMock) => PromiseLikeOrValue<Result>,
    timeout = 10,
    timeBefore = 0,
  ) {
    const clockInternal = new ClockMock()
    const clockTime = clockInternal.time
    const timeStart = clockTime.value()
    clockTime.addValue(timeBefore)
    const abortController = new AbortControllerFast()
    const logError = vi.fn()
    let signal!: IAbortSignalFast
    const result = callWithTimeout(
      abortSignal => {
        signal = abortSignal
        return getResult(clockTime)
      },
      abortController.signal,
      timeout,
      timeStart,
      { clockInternal, runLogger: { logError } },
    )
    return { clockTime, abortController, logError, signal, result }
  }

  function waitForever() {
    return new Promise<never>(() => {})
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

  it('1 ms after the timeout, the wait ends with the TimeoutError with which the signal aborts', async () => {
    const { clockTime, signal, result } = createCall(waitForever)
    clockTime.addValue(10)
    expect(signal.aborted).toBe(false)
    clockTime.addValue(1)
    expect(signal.reason).toBeInstanceOf(TimeoutError)
    await expect(result).rejects.toBe(signal.reason)
    await expect(result).rejects.toThrow(
      '[test-variants] test timeout 10ms exceeded',
    )
  })

  it('the timeout counts from timeStart, and the time that is left is rounded up', async () => {
    // 10 - 5.25 = 4.75 ms are left, so the timer gets 5 + 1 ms
    const { clockTime, signal, result } = createCall(waitForever, 10, 5.25)
    clockTime.addValue(5.75)
    expect(signal.aborted).toBe(false)
    clockTime.addValue(0.25)
    await expect(result).rejects.toThrow(TimeoutError)
  })

  it('a timeout of Infinity ends the wait after the longest time that a timer can take, 24.8 days', async () => {
    // A platform runs a timer with a longer time at once, and this clock throws for it
    const { clockTime, signal, result } = createCall(waitForever, Infinity)
    clockTime.addValue(TIMEOUT_MAXIMUM - 1)
    expect(signal.aborted).toBe(false)
    clockTime.addValue(1)
    await expect(result).rejects.toThrow(TimeoutError)
  })

  it('an error that a subscriber of the signal throws at the timeout goes into the log, and not out of the timer', async () => {
    const { clockTime, logError, signal, result } = createCall(waitForever)
    signal.subscribe(() => {
      throw ERROR
    })
    clockTime.addValue(11)
    await expect(result).rejects.toThrow(TimeoutError)
    expect(logError.mock.calls).toEqual([
      [expect.any(String), signal.reason, ERROR],
    ])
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
