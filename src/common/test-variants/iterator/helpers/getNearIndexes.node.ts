import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('getNearIndexes', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./getNearIndexes.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(196)
  })
})
