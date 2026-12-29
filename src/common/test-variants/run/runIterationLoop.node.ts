import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('runIterationLoop', () => {
  it('size with the handling of errors and of mode changes', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./runIterationLoop.ts', import.meta.url),
        new URL('./handleError.ts', import.meta.url),
        new URL('./handleModeChange.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(1955)
  })
})
