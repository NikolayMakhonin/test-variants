import { describe, expect, it } from 'vitest'
import { createTestVariants } from './createTestVariants'

describe('createTestVariants', () => {
  const VALUES = Array.from({ length: 10 }, (_, i) => i)

  it(
    'yieldInterval: a run of a million async tests makes all of them, and lets timers run meanwhile',
    { timeout: 30 * 60 * 1000 },
    async () => {
      let timers = 0
      const interval = setInterval(() => {
        timers++
      }, 10)

      const { iterations } = await createTestVariants(async () => {})(
        {
          a: VALUES,
          b: VALUES,
          c: VALUES,
          d: VALUES,
          e: VALUES,
          f: VALUES,
        },
        { log: false, yieldInterval: 100 },
      )
      clearInterval(interval)

      expect(iterations).toBe(1_000_000)
      // Without the waits of yieldInterval, at most one timer runs, at the end of the run
      expect(timers).toBeGreaterThan(1)
    },
  )
})
