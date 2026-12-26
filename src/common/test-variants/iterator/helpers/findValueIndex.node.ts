import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils-local/node'

describe('findValueIndex', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./findValueIndex.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(128)
  })
})
