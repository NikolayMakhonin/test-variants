import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('isSameValue', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./isSameValue.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(157)
  })
})
