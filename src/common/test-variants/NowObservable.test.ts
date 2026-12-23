import { describe, it, expect } from 'vitest'
import { TimeControllerMock } from '@flemist/time-controller'
import { NowObservable } from './NowObservable'

describe('NowObservable', () => {
  it('stops its timer when the last subscriber unsubscribes inside its callback', () => {
    const timeController = new TimeControllerMock()
    const nowObservable = new NowObservable(10, timeController)

    let calls = 0
    const unsubscribe = nowObservable.subscribe(() => {
      calls++
      if (calls === 2) {
        unsubscribe()
      }
    })
    timeController.addTime(10)
    expect(calls).toBe(2)

    // A timer left by the first subscriber would call the second one too
    let callsNext = 0
    nowObservable.subscribe(() => {
      callsNext++
    })
    timeController.addTime(10)
    expect(calls).toBe(2)
    expect(callsNext).toBe(2)
  })

  it('starts no timer when interval changes after the last subscriber unsubscribes', () => {
    const timeController = new TimeControllerMock()
    const nowObservable = new NowObservable(10, timeController)

    const unsubscribe = nowObservable.subscribe(() => {})
    unsubscribe()
    nowObservable.interval = 20

    // A timer started by the change would call the next subscriber too
    let callsNext = 0
    nowObservable.subscribe(() => {
      callsNext++
    })
    timeController.addTime(20)
    expect(callsNext).toBe(2)
  })
})
