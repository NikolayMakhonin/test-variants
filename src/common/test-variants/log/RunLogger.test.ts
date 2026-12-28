import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClockMock, type IClockTime } from '@flemist/simple-utils'
import type { ModeConfig, TestVariantsLogOptions } from '../types'
import { resolveLogOptions } from './logOptions'
import { RunLogger } from './RunLogger'

describe('RunLogger', () => {
  const MODES: ModeConfig[] = [{ mode: 'forward' }, { mode: 'backward' }]

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /**
   * Gives the log of a run that reads the saved files for a second, replays three variants, and tests three more, the
   * first of them in another mode than the others. Each test takes three seconds, and the last one twelve. After the end
   * of the run, ten more seconds pass
   */
  function getLog(options?: TestVariantsLogOptions): string[] {
    const clockTime = new ClockMock().time
    clockTime.addValue(100_000)
    const stats = { tests: 0, maxTestDuration: 3000, iterationsAsync: 0 }
    const modeSource = { mode: MODES[0], modeIndex: 0 }
    const messages: string[] = []

    function runTest(duration: number): void {
      stats.tests++
      clockTime.addValue(duration)
      stats.iterationsAsync += 2
    }

    // The program uses 100 MB at the start of the run, and one more after each second
    function memoryUsage() {}
    memoryUsage.rss = () => (clockTime.value() / 1000) * 2 ** 20
    vi.stubGlobal('process', { memoryUsage })

    const logger = new RunLogger(
      resolveLogOptions({
        progress: 6000,
        ...options,
        func: (type, message) => {
          messages.push(`${type}: ${message}`)
        },
      }),
      clockTime,
      stats,
      modeSource,
    )

    clockTime.addValue(1000)
    logger.logReplaySkipped('a.json')
    logger.logReplayStart(3, 4)
    for (let i = 0; i < 3; i++) {
      runTest(3000)
    }
    logger.logReplayEnd()

    logger.logStart()
    // The time of onModeChange
    clockTime.addValue(1000)
    logger.logMode()
    for (const duration of [3000, 3000, 12_000]) {
      runTest(duration)
      modeSource.mode = MODES[1]
      modeSource.modeIndex = 1
    }
    logger.stopProgress()
    logger.logEnd()
    clockTime.addValue(10_000)

    // Vitest itself needs the real process for expect
    vi.unstubAllGlobals()
    return messages
  }

  it('the log of a run', () => {
    expect(getLog()).toEqual([
      'replay: [test-variants] replay skipped, args not in template; file: a.json',
      'replay: [test-variants] replay, files: 3/4, memory: 101MB',
      'progress: [test-variants] replay, tests: 2 (7.0s), maxTime: 3.0s, async: 2, memory: 107MB (+6.0MB)',
      'replay: [test-variants] replay end, tests: 3 (10s), maxTime: 3.0s, async: 6, memory: 110MB (+10MB)',
      'start: [test-variants] start, memory: 110MB',
      'modeChange: [test-variants] mode[0]: forward',
      'modeChange: [test-variants] mode[1]: backward',
      'progress: [test-variants] tests: 5 (16s), maxTime: 3.0s, async: 8, memory: 116MB (+6.0MB)',
      // The last test still runs
      'progress: [test-variants] tests: 6 (22s), maxTime: 3.0s, async: 10, memory: 122MB (+6.0MB)',
      'progress: [test-variants] tests: 6 (28s), maxTime: 3.0s, async: 10, memory: 128MB (+6.0MB)',
      'completed: [test-variants] end, tests: 6 (29s), maxTime: 3.0s, async: 12, memory: 129MB (+29MB)',
    ])
  })

  it('an option that is off leaves out its messages', () => {
    const messages = getLog()

    function test(options: TestVariantsLogOptions, ...missing: string[]): void {
      expect(getLog(options)).toEqual(
        messages.filter(message => !missing.some(o => message.includes(o))),
      )
    }

    test({ replay: false }, 'replay')
    test({ start: false }, 'start:')
    test({ modeChange: false }, 'modeChange:')
    // A later mode comes only with a progress message
    test({ progress: false }, 'progress:', 'mode[1]')
    test({ progress: Infinity }, 'progress:', 'mode[1]')
    test({ completed: false }, 'completed:')
  })

  it('logMode shows a mode again only after another one', () => {
    const modeSource = { mode: MODES[0], modeIndex: 0 }
    const messages: string[] = []
    const logger = new RunLogger(
      resolveLogOptions({
        func: (_type, message) => {
          messages.push(message)
        },
      }),
      new ClockMock().time,
      { tests: 0, maxTestDuration: 0, iterationsAsync: 0 },
      modeSource,
    )

    for (const modeIndex of [0, 0, 1, 1, 0]) {
      modeSource.mode = MODES[modeIndex]
      modeSource.modeIndex = modeIndex
      logger.logMode()
    }

    expect(messages).toEqual([
      '[test-variants] mode[0]: forward',
      '[test-variants] mode[1]: backward',
      '[test-variants] mode[0]: forward',
    ])
  })

  it('the timer of the progress messages does not keep the process of Node.js running', () => {
    const unref = vi.fn()
    const clockTime: IClockTime = new ClockMock().time
    vi.spyOn(clockTime, 'setTimeout').mockReturnValue({ unref })
    const logger = new RunLogger(
      resolveLogOptions({ func() {} }),
      clockTime,
      { tests: 0, maxTestDuration: 0, iterationsAsync: 0 },
      { mode: MODES[0], modeIndex: 0 },
    )

    logger.logStart()

    expect(unref).toHaveBeenCalledTimes(1)
  })
})
