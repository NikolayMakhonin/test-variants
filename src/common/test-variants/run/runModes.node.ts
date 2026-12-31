import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('runModes', () => {
  it('size with the handling of errors and of mode changes', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./runModes.ts', import.meta.url),
        new URL('./handleTestError.ts', import.meta.url),
        new URL('./handleModeChange.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(2398)
  })
})
