import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('VariantLimit', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./VariantLimit.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(748)
  })
})
