import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('callWithTimeout', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./callWithTimeout.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(613)
  })
})
