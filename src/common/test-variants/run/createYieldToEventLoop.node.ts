import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('createYieldToEventLoop', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./createYieldToEventLoop.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(256)
  })
})
