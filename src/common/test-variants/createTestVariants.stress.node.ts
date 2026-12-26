import { describe, it } from 'vitest'
import { runStressTest } from './-test/runStressTest'

describe(
  'test-variants > createTestVariants variants endless',
  { timeout: 7 * 24 * 60 * 60 * 1000 },
  () => {
    it('variants', async () => {
      await runStressTest({ useToFindBestError: true })
    })
  },
)
