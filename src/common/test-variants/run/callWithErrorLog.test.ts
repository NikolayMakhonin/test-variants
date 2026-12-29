import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PromiseLikeOrValue } from '@flemist/simple-utils'
import { callWithErrorLog } from './callWithErrorLog'

type Event = { tests: number }

describe('callWithErrorLog', () => {
  const EVENT: Event = { tests: 1 }
  const ERROR = new Error('error of the callback')
  const logError = vi.fn()

  afterEach(() => {
    logError.mockClear()
  })

  function callOnEnd(onEnd: (event: Event) => PromiseLikeOrValue<void>) {
    return callWithErrorLog('onEnd', onEnd, EVENT, { logError })
  }

  it('the callback gets the event, and without a promise the call gives nothing', () => {
    const events: Event[] = []
    const result = callOnEnd(event => {
      events.push(event)
    })
    expect(result).toBeUndefined()
    expect(events).toEqual([EVENT])
    expect(events[0]).toBe(EVENT)
    expect(logError).not.toHaveBeenCalled()
  })

  it('the call gives a promise for a promise, and for an object whose method then returns nothing', async () => {
    const thenable = {
      then(resolve: () => void) {
        resolve()
      },
    } as PromiseLike<void>
    for (const promise of [Promise.resolve(), thenable]) {
      const result = callOnEnd(() => promise)
      expect(result).toBeInstanceOf(Promise)
      await result
    }
    expect(logError).not.toHaveBeenCalled()
  })

  it('an error is logged with the event, and goes on to the caller', async () => {
    const logged = ['error in onEnd', EVENT, ERROR]
    expect(() =>
      callOnEnd(() => {
        throw ERROR
      }),
    ).toThrow(ERROR)
    expect(logError.mock.calls).toEqual([logged])

    await expect(callOnEnd(() => Promise.reject(ERROR))).rejects.toBe(ERROR)
    expect(logError.mock.calls).toEqual([logged, logged])
  })
})
