import { describe, it } from 'vitest'
import { log } from './-test/helpers/log'
import { runStressTest } from './-test/runStressTest'

// The same test as in createTestVariants.stress.node.ts, but with a time limit. That file runs it until someone stops it
describe(
  'createTestVariants: random runs behave as TestVariantsRunOptions describes',
  { timeout: 7 * 60 * 60 * 1000 },
  () => {
    // Don't change these limits
    const limitTime = 120 * 1000
    const LIMIT_TIME_MIN = 110 * 1000
    const LIMIT_TIME_MAX = 160 * 1000

    it('for two minutes', async () => {
      const timeStart = performance.now()
      await runStressTest({ limitTime })

      // Validate stress test execution time
      const elapsedMs = performance.now() - timeStart
      const elapsedSeconds = elapsedMs / 1000
      const limitTimeSeconds = limitTime / 1000
      if (elapsedMs < LIMIT_TIME_MIN) {
        throw new Error(
          `Stress test completed too fast: ${elapsedSeconds.toFixed(1)}s (expected ${limitTimeSeconds}s)\n` +
            `Possible cause: false positive result, not all iterations executed, early termination bug, etc`,
        )
      }
      if (elapsedMs > LIMIT_TIME_MAX) {
        throw new Error(
          `Stress test took too long: ${elapsedSeconds.toFixed(1)}s (expected ${limitTimeSeconds}s)\n` +
            `Possible cause: hang, infinite loop, non-working time limit, etc`,
        )
      }
      log(`Stress test execution time: ${elapsedSeconds.toFixed(1)}s (OK)`)
    })
  },
)
