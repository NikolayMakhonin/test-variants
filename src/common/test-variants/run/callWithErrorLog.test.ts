import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import type { PromiseLikeOrValue } from '@flemist/simple-utils'
import { callWithErrorLog } from './callWithErrorLog'

type Event = { tests: number }

describe('callWithErrorLog', () => {
  const EVENT: Event = { tests: 1 }
  const ERROR = new Error('error of the callback')
  /** The args of the call of logError for this error */
  const LOGGED = ['error in onEnd', EVENT, ERROR]
  const logError = vi.fn()

  afterEach(() => {
    logError.mockClear()
  })

  function callOnEnd(
    onEnd: (event: Event) => PromiseLikeOrValue<void>,
    abortSignal: IAbortSignalFast = new AbortControllerFast().signal,
  ) {
    return callWithErrorLog('onEnd', onEnd, EVENT, abortSignal, { logError })
  }

  it('the callback gets the event, and without a promise the call gives false', () => {
    const events: Event[] = []
    const result = callOnEnd(event => {
      events.push(event)
    })
    expect(result).toBe(false)
    expect(events).toEqual([EVENT])
    expect(events[0]).toBe(EVENT)
    expect(logError).not.toHaveBeenCalled()
  })

  it('the call gives a promise of false for a promise, and for an object whose method then returns nothing', async () => {
    const thenable = {
      then(resolve: () => void) {
        resolve()
      },
    } as PromiseLike<void>
    // The type allows no value here, but a callback whose result has the type any can give one
    const promiseOfValue = Promise.resolve('value') as Promise<unknown>
    for (const promise of [
      Promise.resolve(),
      promiseOfValue as Promise<void>,
      thenable,
    ]) {
      const result = callOnEnd(() => promise)
      expect(result).toBeInstanceOf(Promise)
      expect(await result).toBe(false)
    }
    expect(logError).not.toHaveBeenCalled()
  })

  it('an error is logged with the event, and goes on to the caller', async () => {
    expect(() =>
      callOnEnd(() => {
        throw ERROR
      }),
    ).toThrow(ERROR)
    expect(logError.mock.calls).toEqual([LOGGED])

    await expect(callOnEnd(() => Promise.reject(ERROR))).rejects.toBe(ERROR)
    expect(logError.mock.calls).toEqual([LOGGED, LOGGED])
  })

  it('an error after an abort of the run is only logged, and the call gives true', async () => {
    const abortController = new AbortControllerFast()
    const { signal } = abortController

    const result = callOnEnd(() => {
      abortController.abort()
      throw ERROR
    }, signal)
    expect(result).toBe(true)
    expect(logError.mock.calls).toEqual([LOGGED])

    expect(await callOnEnd(() => Promise.reject(ERROR), signal)).toBe(true)
    expect(logError.mock.calls).toEqual([LOGGED, LOGGED])

    expect(callOnEnd(() => {}, signal)).toBe(false)
    expect(await callOnEnd(() => Promise.resolve(), signal)).toBe(false)
    expect(logError).toHaveBeenCalledTimes(2)
  })
})
