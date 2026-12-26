import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils-local/node'

describe('getMemoryUsage', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./getMemoryUsage.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(234)
  })
})
