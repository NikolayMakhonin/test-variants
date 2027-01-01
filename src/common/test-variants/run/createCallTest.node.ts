import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('createCallTest', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./createCallTest.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(1818)
  })
})
