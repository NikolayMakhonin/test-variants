import { describe, expect, it } from 'vitest'
import type { PromiseLikeOrValue } from '@flemist/simple-utils'
import { resolveLogOptions } from '../log/logOptions'
import { callWithErrorLog } from './callWithErrorLog'

type Event = { tests: number }

describe('callWithErrorLog', () => {
  const EVENT: Event = { tests: 1 }
  const ERROR = new Error('error of the callback')
  const MESSAGE =
    'error: [test-variants] error in onEnd: {"tests":1}\nerror of the callback'

  // Adds the messages of the log to messages
  function callOnEnd(
    onEnd: (event: Event) => PromiseLikeOrValue<void>,
    messages: string[],
    logError?: boolean,
  ) {
    return callWithErrorLog(
      'onEnd',
      onEnd,
      EVENT,
      resolveLogOptions({
        error: logError,
        func: (type, message) => {
          messages.push(`${type}: ${message}`)
        },
        format: obj =>
          obj instanceof Error ? obj.message : JSON.stringify(obj),
      }),
    )
  }

  it('the callback gets the event, and without a promise the call gives nothing', () => {
    const events: Event[] = []
    const messages: string[] = []
    const result = callOnEnd(event => {
      events.push(event)
    }, messages)
    expect(result).toBeUndefined()
    expect(events).toEqual([EVENT])
    expect(events[0]).toBe(EVENT)
    expect(messages).toEqual([])
  })

  it('the call gives a promise for a promise, and for an object whose method then returns nothing', async () => {
    const messages: string[] = []
    const thenable = {
      then(resolve: () => void) {
        resolve()
      },
    } as PromiseLike<void>
    for (const promise of [Promise.resolve(), thenable]) {
      const result = callOnEnd(() => promise, messages)
      expect(result).toBeInstanceOf(Promise)
      await result
    }
    expect(messages).toEqual([])
  })

  it('an error is logged with the event, and goes on to the caller', async () => {
    const messages: string[] = []
    expect(() =>
      callOnEnd(() => {
        throw ERROR
      }, messages),
    ).toThrow(ERROR)
    expect(messages).toEqual([MESSAGE])

    await expect(callOnEnd(() => Promise.reject(ERROR), messages)).rejects.toBe(
      ERROR,
    )
    expect(messages).toEqual([MESSAGE, MESSAGE])
  })

  it('without log.error, an error only goes on to the caller', () => {
    const messages: string[] = []
    expect(() =>
      callOnEnd(
        () => {
          throw ERROR
        },
        messages,
        false,
      ),
    ).toThrow(ERROR)
    expect(messages).toEqual([])
  })
})
