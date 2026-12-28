import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('createTestRun', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./createTestRun.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(1808)
  })
})
