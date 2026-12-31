import { describe, expect, it } from 'vitest'
import type { ModeChangeEvent, OnModeChangeCallback } from '../types'
import { createRunContext } from './createRunContext'
import { handleModeChange } from './handleModeChange'

describe('handleModeChange', () => {
  const EVENT: ModeChangeEvent = {
    mode: { mode: 'forward' },
    modeIndex: 0,
    tests: 0,
  }
  const ERROR = new Error('error of the callback')
  /** The message of the log about this error */
  const MESSAGE = `[test-variants] error in onModeChange: ${JSON.stringify(EVENT)}\n${ERROR.message}`

  function create(onModeChange: OnModeChangeCallback) {
    const messages: string[] = []
    const runContext = createRunContext(
      () => {},
      { a: [1] },
      {
        onModeChange,
        log: {
          func: (_type, message) => {
            messages.push(message)
          },
          format: o => (o instanceof Error ? o.message : JSON.stringify(o)),
        },
      },
      null,
    )
    return {
      messages,
      abortController: runContext.abortController,
      call: () => handleModeChange(runContext),
    }
  }

  it('the callback gets the mode that has the turn, and without a promise the call gives none', () => {
    const events: ModeChangeEvent[] = []
    const { messages, call } = create(event => {
      events.push(event)
    })
    expect(call()).toBeUndefined()
    expect(events).toEqual([EVENT])
    expect(messages).toEqual([])
  })

  it('the call gives a promise for a promise, and for an object whose method then returns nothing', async () => {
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
      const { messages, call } = create(() => promise)
      const result = call()
      expect(result).toBeInstanceOf(Promise)
      await result
      expect(messages).toEqual([])
    }
  })

  it('an error is logged with the event, and goes on to the caller', async () => {
    const throwing = create(() => {
      throw ERROR
    })
    expect(throwing.call).toThrow(ERROR)
    expect(throwing.messages).toEqual([MESSAGE])

    const rejecting = create(() => Promise.reject(ERROR))
    await expect(rejecting.call()).rejects.toBe(ERROR)
    expect(rejecting.messages).toEqual([MESSAGE])
  })

  it('an error after an abort of the run is only logged', async () => {
    for (const isAsync of [false, true]) {
      const { messages, abortController, call } = create(() => {
        abortController.abort()
        if (isAsync) {
          return Promise.reject(ERROR)
        }
        throw ERROR
      })
      await call()
      expect(messages).toEqual([MESSAGE])
    }
  })
})
