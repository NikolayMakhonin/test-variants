import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('handleFailedTest', () => {
  it('size with the failure and with the abort that logs an error', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./handleFailedTest.ts', import.meta.url),
        new URL('./FailedTest.ts', import.meta.url),
        new URL('./abortWithErrorLog.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(3204)
  })
})
