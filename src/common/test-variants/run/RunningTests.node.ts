import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('RunningTests', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./RunningTests.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(345)
  })
})
