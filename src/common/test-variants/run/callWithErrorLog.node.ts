import { describe, expect, it } from 'vitest'
import { calcMinifiedSize } from '@flemist/simple-utils/node'

describe('callWithErrorLog', () => {
  it('size', async () => {
    expect(
      await calcMinifiedSize([
        new URL('./callWithErrorLog.ts', import.meta.url),
        new URL('./throwWithLog.ts', import.meta.url),
      ]),
    ).toBeLessThanOrEqual(398)
  })
})
