import { describe, expect, it, vi } from 'vitest'
import { AbortControllerFast } from '@flemist/abort-controller-fast'
import { abortWithErrorLog } from './abortWithErrorLog'

describe('abortWithErrorLog', () => {
  it('aborts the signal with the reason, and logs an error that a subscriber throws', () => {
    const reason = new Error('reason of the abort')
    const error = new Error('error of the subscriber')

    function getLogged(subscriber: () => void): unknown[][] {
      const abortController = new AbortControllerFast()
      const logError = vi.fn()
      abortController.signal.subscribe(subscriber)
      abortWithErrorLog(abortController, reason, { logError })
      expect(abortController.signal.reason).toBe(reason)
      return logError.mock.calls
    }

    expect(getLogged(() => {})).toEqual([])
    expect(
      getLogged(() => {
        throw error
      }),
    ).toEqual([
      [
        'error in a subscriber of abortSignal, reason of the abort',
        reason,
        error,
      ],
    ])
  })
})
