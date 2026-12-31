import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('savedVariant', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./savedVariant.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(767)
  })
})
