import { describe, expect, it } from 'vitest'
import { ClockMock, waitMicrotasks } from '@flemist/simple-utils'
import { createYieldToEventLoop } from './createYieldToEventLoop'

describe('createYieldToEventLoop', () => {
  function create(yieldInterval: number) {
    const clock = new ClockMock()
    const yieldToEventLoop = createYieldToEventLoop(
      { yieldInterval, clockInternal: clock },
      {
        // As if a test has ended just now
        get timeLastTest() {
          return clock.time.value()
        },
      },
    )
    return { clock, yieldToEventLoop }
  }

  it('with Infinity there is never a wait, and with 0 there is one after each test', async () => {
    const never = create(Infinity)
    never.clock.time.addValue(1e9)
    expect(never.yieldToEventLoop()).toBeNull()

    const always = create(0)
    for (let i = 0; i < 2; i++) {
      const promise = always.yieldToEventLoop()
      expect(promise).not.toBeNull()
      await promise
    }
  })

  it('the interval counts from the end of the last wait, which another run can make long', async () => {
    const { clock, yieldToEventLoop } = create(10)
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

  it('a timer that is due, and any other event, comes before the promise resolves', async () => {
    const { clock, yieldToEventLoop } = create(10)
    for (const startEvent of [
      (callback: () => void) => setTimeout(callback, 5),
      (callback: () => void) => waitMicrotasks().then(callback),
    ]) {
      // After a message, Node.js goes through its timers only in the second turn of the event loop
      await receiveMessage()
      let isHandled = false
      void startEvent(() => {
        isHandled = true
      })
      const timeStart = performance.now()
      while (performance.now() - timeStart < 50) {
        // Blocks the event, as a sync test does. After only 10 ms, Firefox does not take the timer for due yet
      }
      clock.time.addValue(10)
      await yieldToEventLoop()
      expect(isHandled).toBe(true)
    }
  })
})

/** Resolves in the event of a message */
async function receiveMessage(): Promise<void> {
  const { port1, port2 } = new MessageChannel()
  await new Promise(resolve => {
    port1.onmessage = resolve
    port2.postMessage(null)
  })
  // Else the open port would keep Node.js running
  port1.close()
}
