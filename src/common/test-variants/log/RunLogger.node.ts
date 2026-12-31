import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('RunLogger', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./RunLogger.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(2508)
  })
})
