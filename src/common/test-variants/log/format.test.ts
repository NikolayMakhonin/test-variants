import { describe, expect, it } from 'vitest'
import type { ModeConfig } from '../types'
import {
  formatErrorVariant,
  formatMemory,
  formatModeConfig,
  formatTestStats,
} from './format'

describe('formatTestStats', () => {
  it('base', () => {
    expect(formatTestStats(615, 5000, 48, 12)).toBe(
      'tests: 615 (5.0s), maxTime: 0.048s, async: 12',
    )
  })

  it('durations', () => {
    function test(ms: number, expected: string): void {
      expect(formatTestStats(0, ms, ms, 0)).toBe(
        `tests: 0 (${expected}), maxTime: ${expected}, async: 0`,
      )
    }

    test(0, '0.000s')
    test(99, '0.099s')
    test(100, '0.10s')
    test(990, '0.99s')
    test(1000, '1.0s')
    test(9900, '9.9s')
    test(10_000, '10s')
    test(59_000, '59s')
    test(60_000, '1.0m')
    test(90_000, '1.5m')
    test(600_000, '10m')
    test(3_540_000, '59m')
    test(3_600_000, '1.0h')
    test(36_000_000, '10h')
  })
})

describe('formatMemory', () => {
  const MEGABYTE = 2 ** 20

  it('base', () => {
    expect(formatMemory(null)).toBe('')
    expect(formatMemory(null, 1)).toBe('')
    expect(formatMemory(139 * MEGABYTE)).toBe(', memory: 139MB')
    expect(formatMemory(139 * MEGABYTE, null)).toBe(', memory: 139MB')
  })

  it('sizes, and the change of the memory', () => {
    function test(
      megabytes: number,
      megabytesPrev: number,
      expected: string,
    ): void {
      expect(formatMemory(megabytes * MEGABYTE, megabytesPrev * MEGABYTE)).toBe(
        `, memory: ${expected}`,
      )
    }

    test(0, 0, '0.0MB (+0.0MB)')
    test(9.9, 0, '9.9MB (+9.9MB)')
    test(148, 138, '148MB (+10MB)')
    test(138, 148, '138MB (-10MB)')
    test(1023, 1031.8, '1023MB (-8.8MB)')
    test(1024, 2560, '1.0GB (-1.5GB)')
    test(10_240, 0, '10GB (+10GB)')
  })
})

describe('formatModeConfig', () => {
  function test(modeConfig: ModeConfig, expected: string): void {
    expect(formatModeConfig(modeConfig, 1)).toBe(`mode[1]: ${expected}`)
  }

  it('base', () => {
    test({ mode: 'random' }, 'random')
    test({ mode: 'forward', cycles: null, limitTests: undefined }, 'forward')
    test({ mode: 'random', limitTests: 0 }, 'random, limitTests=0')
    test(
      { mode: 'random', nearBestError: true, limitTests: 10 },
      'random, nearBestError=true, limitTests=10',
    )
    test(
      { mode: 'backward', limitTests: 10, limitTime: 90_000 },
      'backward, limitTests=10, limitTime=1.5m',
    )
    test(
      { mode: 'forward', cycles: 2, attemptsPerVariant: 3 },
      'forward, cycles=2, attemptsPerVariant=3',
    )
  })
})

describe('formatErrorVariant', () => {
  it('base', () => {
    expect(formatErrorVariant({ a: 1 }, 5, o => JSON.stringify(o))).toBe(
      'error variant: {"a":1}\ntest index: 5',
    )
  })
})
