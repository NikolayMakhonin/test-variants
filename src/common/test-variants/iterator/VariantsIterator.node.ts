import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('VariantsIterator', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./VariantsIterator.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(1901)
  })
})
