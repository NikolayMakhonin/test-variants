import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('template', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([new URL('./template.ts', import.meta.url)]),
    ).toBeLessThanOrEqual(474)
  })
})
