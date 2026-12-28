import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('VariantCursor', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./VariantCursor.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(2311)
  })
})
