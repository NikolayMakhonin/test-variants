import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('getOwnValue', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./getOwnValue.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(102)
  })
})
