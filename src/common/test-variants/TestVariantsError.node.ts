import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('TestVariantsError', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./TestVariantsError.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(598)
  })
})
