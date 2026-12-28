import { describe, expect, it } from 'vitest'
import { ClockMock, waitMicrotasks } from '@flemist/simple-utils'
import { createYieldToEventLoop } from './createYieldToEventLoop'

type Options = {
  GC_Iterations?: number
  GC_IterationsAsync?: number
  GC_Interval?: number
}

describe('createYieldToEventLoop', () => {
  function create(options: Options) {
    const clock = new ClockMock()
    const state = { iterations: 0, iterationsAsync: 0 }
    const yieldToEventLoop = createYieldToEventLoop(
      {
        GC_Iterations: 0,
        GC_IterationsAsync: 0,
        GC_Interval: 0,
        clockInternal: clock,
        ...options,
      },
      state,
    )
    return { clock, state, yieldToEventLoop }
  }

  it('0 turns each option off', () => {
    const { clock, state, yieldToEventLoop } = create({})
    clock.time.addValue(1e9)
    state.iterations = 1e9
    state.iterationsAsync = 1e9
    expect(yieldToEventLoop()).toBeNull()
  })

  it('GC_Iterations and GC_IterationsAsync count from the last wait', async () => {
    for (const [option, name] of [
      ['GC_Iterations', 'iterations'],
      ['GC_IterationsAsync', 'iterationsAsync'],
    ] as const) {
      const { state, yieldToEventLoop } = create({ [option]: 10 })
      // One test can make many iterations, as the last one here
      for (const [countBefore, count] of [
        [9, 10],
        [19, 25],
      ]) {
        state[name] = countBefore
        expect(yieldToEventLoop()).toBeNull()
        state[name] = count
        const promise = yieldToEventLoop()
        expect(promise).not.toBeNull()
        await promise
      }
    }
  })

  it('GC_Interval counts from the end of the last wait, which another run can make long', async () => {
    const { clock, yieldToEventLoop } = create({ GC_Interval: 10 })
    for (const testDuration of [1, 6]) {
      clock.time.addValue(9)
      expect(yieldToEventLoop()).toBeNull()
      clock.time.addValue(testDuration)
      const promise = yieldToEventLoop()
      expect(promise).not.toBeNull()
      clock.time.addValue(100)
      await promise
    }
  })

  it('other events run before the promise resolves', async () => {
    const { state, yieldToEventLoop } = create({ GC_Iterations: 1 })
    state.iterations = 1
    let isEventHandled = false
    void waitMicrotasks().then(() => {
      isEventHandled = true
    })
    await yieldToEventLoop()
    expect(isEventHandled).toBe(true)
  })
})
