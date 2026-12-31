import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('createTestVariants', () => {
  it('size with the start and the end of a run', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./createTestVariants.ts', import.meta.url),
        new URL('./run/runTestVariants.ts', import.meta.url),
        new URL('./run/createRunContext.ts', import.meta.url),
        new URL('./run/resolveRunOptions.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(3085)
  })
})
