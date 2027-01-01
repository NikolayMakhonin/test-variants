import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TestVariantsRunOptions } from '../types'
import { type LogOptionsResolved, resolveLogOptions } from './resolveLogOptions'

describe('resolveLogOptions', () => {
  /** `expected` holds what differs from the defaults */
  function test(
    log: TestVariantsRunOptions['log'],
    expected: Partial<LogOptionsResolved>,
  ): void {
    expect(resolveLogOptions(log)).toEqual({
      progressInterval: 5000,
      debug: false,
      func: expect.any(Function) as unknown,
      format: expect.any(Function) as unknown,
      ...expected,
    })
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('base', () => {
    for (const log of [undefined, null, true, {}]) {
      test(log, {})
    }
    test({ progressInterval: null, debug: null, func: null, format: null }, {})
    test(false, { func: null })
  })

  it('each option by itself', () => {
    const func = vi.fn()
    const format = vi.fn()
    test({ progressInterval: 0 }, { progressInterval: 0 })
    test({ progressInterval: 10 }, { progressInterval: 10 })
    test({ debug: true }, { debug: true })
    test({ func }, { func })
    test({ format }, { format })
  })

  it('by default, func writes the message into the console, and format shows objects of a class by its name', () => {
    const { func, format } = resolveLogOptions(null)

    const consoleLog = vi.spyOn(console, 'log').mockReturnValue(undefined)
    func?.('start', 'message')
    expect(consoleLog.mock.calls).toEqual([['message']])

    class Item {
      value = 1
    }
    expect(format({ item: new Item(), getItem: () => 1 })).toBe(
      '{\n  item: Item,\n  getItem: function getItem\n}',
    )
  })
})
