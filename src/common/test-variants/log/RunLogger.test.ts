import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClockMock, type IClockTime } from '@flemist/simple-utils'
import { type RunningTest, RunningTests } from '../run/RunningTests'
import type { ModeConfig, TestVariantsLogOptions } from '../types'
import { RunLogger } from './RunLogger'

describe('RunLogger', () => {
  const MODES: ModeConfig[] = [{ mode: 'forward' }, { mode: 'backward' }]

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  /** The logger calls it with an error of func or format. In these tests, neither of them throws */
  function abortRun(error: unknown): void {
    throw error
  }

  /** Creates the logger of a run that has made no test yet */
  function createLogger(
    log?: null | TestVariantsLogOptions,
    modeSource = { mode: MODES[0], modeIndex: 0 },
  ) {
    const clock = new ClockMock()
    const stats = {
      tests: 0,
      maxTestDuration: 0,
      iterationsAsync: 0,
      runningTests: new RunningTests(),
    }
    const messages: string[] = []
    const logger = new RunLogger(
      {
        ...log,
        func: (type, message) => {
          messages.push(`${type}: ${message}`)
        },
        format: obj =>
          obj instanceof Error ? obj.message : JSON.stringify(obj),
      },
      clock.time,
      stats,
      modeSource,
      abortRun,
    )
    return { clock, stats, messages, logger }
  }

  /**
   * Gives the log of a run that reads the saved files for a second, replays three variants, and tests three more, the
   * first of them in another mode than the others. Each test takes three seconds, and the last one twelve. After the end
   * of the run, ten more seconds pass
   */
  function getLog(progressInterval: number): string[] {
    const clockTime = new ClockMock().time
    clockTime.addValue(100_000)
    const stats = {
      tests: 0,
      maxTestDuration: 3000,
      iterationsAsync: 0,
      runningTests: new RunningTests(),
    }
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
      {
        progressInterval,
        func: (type, message) => {
          messages.push(`${type}: ${message}`)
        },
      },
      clockTime,
      stats,
      modeSource,
      abortRun,
    )

    clockTime.addValue(1000)
    logger.logReplaySkipped('a.json')
    logger.logReplayMissingArgs('b.json', {}, { a: 1 })
    logger.logReplayStart(3, 4)
    for (let i = 0; i < 3; i++) {
      runTest(3000)
    }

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
    expect(getLog(6000)).toEqual([
      'replay: [test-variants] replay skipped, args not in template; file: a.json',
      'replay: [test-variants] replay, missing args get the first values of their templates; file: b.json; args: {\n  a: 1\n}',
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

  it('with the interval Infinity, no timer starts, and neither progress messages nor later modes come', () => {
    const { clock, logger } = createLogger({ progressInterval: Infinity })
    logger.logStart()
    expect(clock.time.queueSize).toBe(0)

    expect(getLog(Infinity)).toEqual(
      getLog(6000).filter(
        // A later mode comes only with a progress message
        o => !o.startsWith('progress:') && !o.includes('mode[1]'),
      ),
    )
  })

  it('with log: false, nothing goes to the console, no timer starts, and nothing is computed for a message', () => {
    const consoleLog = vi.spyOn(console, 'log').mockReturnValue(undefined)
    const clockTime = new ClockMock().time
    const readArg = vi.fn(() => 1)
    const args = {
      get a() {
        return readArg()
      },
    }
    function memoryUsage() {}
    memoryUsage.rss = vi.fn(() => 0)
    vi.stubGlobal('process', { memoryUsage })

    const logger = new RunLogger(
      false,
      clockTime,
      {
        tests: 0,
        maxTestDuration: 0,
        iterationsAsync: 0,
        runningTests: new RunningTests(),
      },
      { mode: MODES[0], modeIndex: 0 },
      abortRun,
    )
    logger.logReplayMissingArgs('a.json', {}, args)
    logger.logReplayStart(1, 1)
    logger.logStart()
    logger.logMode()
    logger.logTestError(args, 0, new Error('error of the test'))
    logger.logEnd()

    // Vitest itself needs the real process for expect
    vi.unstubAllGlobals()
    expect(consoleLog).not.toHaveBeenCalled()
    expect(clockTime.queueSize).toBe(0)
    expect(memoryUsage.rss).not.toHaveBeenCalled()
    expect(readArg).not.toHaveBeenCalled()
  })

  it('the messages about errors, and those for debugging, which are off by default', () => {
    function getErrorLog(options?: TestVariantsLogOptions): string[] {
      const { messages, logger } = createLogger(options)
      logger.logTestError({ a: 1 }, 2, new Error('error of the test'))
      logger.logError(
        'error in onEnd',
        { testIndex: 3 },
        new Error('error of it'),
      )
      logger.logDebug('debug iteration: 0')
      return messages
    }

    const errors = [
      'error: [test-variants] error variant: {"a":1}\ntest index: 2\nerror of the test',
      'error: [test-variants] error in onEnd: {"testIndex":3}\nerror of it',
    ]
    expect(getErrorLog()).toEqual(errors)
    expect(getErrorLog({ debug: true })).toEqual([
      ...errors,
      'debug: [test-variants] debug iteration: 0',
    ])
  })

  it('logReplayMissingArgs names only the args that the file lacks, and is silent without them', () => {
    const { messages, logger } = createLogger()

    // JSON leaves an arg with undefined out of the file
    const args = { a: 1, b: undefined, seed: 2 }
    logger.logReplayMissingArgs('a.json', { a: 1, seed: 2 }, args)
    expect(messages).toEqual([])

    const savedArgs = { a: 1, b: undefined }
    logger.logReplayMissingArgs('b.json', savedArgs, { a: 1, b: 2, c: 'd' })
    expect(messages).toEqual([
      'replay: [test-variants] replay, missing args get the first values of their templates; file: b.json; args: {"b":2,"c":"d"}',
    ])
  })

  it('format gives the text of a value as the messages show it', () => {
    const { logger } = createLogger()
    expect(logger.format({ a: 1 })).toBe('{"a":1}')
    expect(logger.format(new Error('error of the test'))).toBe(
      'error of the test',
    )
  })

  it('logMode shows a mode again only after another one', () => {
    const modeSource = { mode: MODES[0], modeIndex: 0 }
    const { messages, logger } = createLogger(null, modeSource)

    for (const modeIndex of [0, 0, 1, 1, 0]) {
      modeSource.mode = MODES[modeIndex]
      modeSource.modeIndex = modeIndex
      logger.logMode()
    }

    expect(messages).toEqual([
      'modeChange: [test-variants] mode[0]: forward',
      'modeChange: [test-variants] mode[1]: backward',
      'modeChange: [test-variants] mode[0]: forward',
    ])
  })

  it('after each progress message, the log names the first started test that has run for the whole interval, and each test only once', () => {
    const { clock, stats, messages, logger } = createLogger({
      progressInterval: 1000,
    })

    function startTest(): RunningTest {
      const index = stats.tests
      stats.tests++
      return stats.runningTests.add(index, { a: index })
    }

    function getMessage(index: number): string {
      return `progress: [test-variants] still running after 1.0s, variant: {"a":${index}}\ntest index: ${index}`
    }

    /** Lets an interval pass, and checks the messages that come after the progress message */
    function test(...expected: string[]): void {
      clock.time.addValue(1000)
      expect(messages.splice(0).slice(1)).toEqual(expected)
    }

    logger.logStart()
    logger.logMode()
    messages.length = 0
    const test0 = startTest()
    startTest()
    // These two have started after the interval has begun
    test()
    test(getMessage(0))
    test(getMessage(1))
    test()

    stats.runningTests.delete(test0)
    const test2 = startTest()
    startTest()
    test()
    stats.runningTests.delete(test2)
    test(getMessage(3))
    test()
    logger.stopProgress()
  })

  it('the timer of the progress messages does not keep the process of Node.js running', () => {
    const { clock, logger } = createLogger()
    const unref = vi.fn()
    const clockTime: IClockTime = clock.time
    vi.spyOn(clockTime, 'setTimeout').mockReturnValue({ unref })

    logger.logStart()

    expect(unref).toHaveBeenCalledTimes(1)
  })
})
