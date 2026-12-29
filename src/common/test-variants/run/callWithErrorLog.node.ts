import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('callWithErrorLog', () => {
  it('size with the abort that logs an error too', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./callWithErrorLog.ts', import.meta.url),
        new URL('./abortWithErrorLog.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(406)
  })
})
