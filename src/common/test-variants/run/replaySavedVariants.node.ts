import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('replaySavedVariants', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./replaySavedVariants.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(1790)
  })
})
