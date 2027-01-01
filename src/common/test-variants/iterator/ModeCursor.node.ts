import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('ModeCursor', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./ModeCursor.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(1191)
  })
})
