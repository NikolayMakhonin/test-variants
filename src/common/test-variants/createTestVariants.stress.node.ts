import { describe, it } from 'vitest'
import { runStressTest } from './-test/runStressTest'

describe(
  'createTestVariants: random runs behave as TestVariantsRunOptions describes',
  { timeout: 7 * 24 * 60 * 60 * 1000 },
  () => {
    it('until someone stops them', async () => {
      await runStressTest({ useToFindBestError: true })
    })
  },
)
