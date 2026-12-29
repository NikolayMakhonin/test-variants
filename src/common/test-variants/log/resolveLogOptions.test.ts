import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TestVariantsLogOptions } from '../types'
import { resolveLogOptions } from './resolveLogOptions'

describe('resolveLogOptions', () => {
  const DEFAULTS = {
    replay: true,
    start: true,
    progress: 5000,
    completed: true,
    error: true,
    modeChange: true,
    debug: false,
  }
  const OFF = {
    replay: false,
    start: false,
    progress: false,
    completed: false,
    error: false,
    modeChange: false,
    debug: false,
  }

  function test(
    options: null | undefined | boolean | TestVariantsLogOptions,
    expected: TestVariantsLogOptions,
  ): void {
    expect(resolveLogOptions(options)).toEqual({
      func: expect.any(Function) as unknown,
      format: expect.any(Function) as unknown,
      ...expected,
    })
  }

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('base', () => {
    test(null, DEFAULTS)
    test(undefined, DEFAULTS)
    test(true, DEFAULTS)
    test({}, DEFAULTS)
    test({ replay: null, progress: null, func: null, format: null }, DEFAULTS)
    test(false, OFF)
    test(OFF, OFF)
  })

  it('each option by itself', () => {
    test({ replay: false }, { ...DEFAULTS, replay: false })
    test({ start: false }, { ...DEFAULTS, start: false })
    test({ completed: false }, { ...DEFAULTS, completed: false })
    test({ error: false }, { ...DEFAULTS, error: false })
    test({ modeChange: false }, { ...DEFAULTS, modeChange: false })
    test({ debug: true }, { ...DEFAULTS, debug: true })
    test({ progress: true }, DEFAULTS)
    test({ progress: false }, { ...DEFAULTS, progress: false })
    test({ progress: 0 }, { ...DEFAULTS, progress: 0 })
    test({ progress: 10 }, { ...DEFAULTS, progress: 10 })
  })

  it('func and format', () => {
    const func = vi.fn()
    const format = vi.fn()
    test({ func, format }, { ...DEFAULTS, func, format })

    const consoleLog = vi.spyOn(console, 'log').mockReturnValue(undefined)
    const defaults = resolveLogOptions(null)
    defaults.func('start', 'message')
    expect(consoleLog.mock.calls).toEqual([['message']])

    class Item {
      value = 1
    }
    expect(defaults.format({ item: new Item(), getItem: () => 1 })).toBe(
      '{\n  item: Item,\n  getItem: function getItem\n}',
    )
  })
})
