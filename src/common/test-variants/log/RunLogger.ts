import {
  type IClockTime,
  type Obj,
  TIMEOUT_MAXIMUM,
} from '@flemist/simple-utils'
import { getOwnValue } from '../helpers/getOwnValue'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { RunState } from '../run/createRunState'
import type {
  TestVariantsLogFormat,
  TestVariantsLogType,
  TestVariantsRunOptions,
} from '../types'
import {
  formatErrorVariant,
  formatLongTest,
  formatMemory,
  formatModeConfig,
  formatTestStats,
  LOG_PREFIX,
} from './format'
import { getMemoryUsage } from './getMemoryUsage'
import { type LogOptionsResolved, resolveLogOptions } from './resolveLogOptions'

/** What the messages show about the tests that have run. The run changes these values while it goes on */
type TestStats = Pick<
  RunState<Obj>,
  'tests' | 'maxTestDuration' | 'iterationsAsync' | 'runningTests'
>

/** Gives the mode that has the turn */
type ModeSource = Pick<VariantsIterator<Obj>, 'mode' | 'modeIndex'>

/** Only the timers of Node.js have unref, after which the process can end before the timer runs */
type ProgressTimer = { unref?: () => void }

/**
 * Writes the whole log of a run: its course, its errors, and what serves to debug this library. Each message comes only if
 * its option is on. If there are saved variants, a run begins with their replay, which tests them before all others
 */
export class RunLogger {
  readonly #options: LogOptionsResolved
  readonly #clockTime: IClockTime
  readonly #stats: TestStats
  readonly #modeSource: ModeSource
  /** Ends the run with this error */
  readonly #abortRun: (error: unknown) => void
  readonly #timeStart: number
  readonly #memoryStart: number | null
  /** Ends the interval until the next progress message */
  #progressTimer: ProgressTimer | null = null
  /** The memory at the start of this interval */
  #memoryIntervalStart: number | null
  /** How many tests have started before this interval */
  #testsIntervalStart = 0
  /** The log has named all running tests with an index below this one */
  #namedTestsEnd = 0
  #isReplay = false
  /** Whether the modes of the run have begun */
  #hasStarted = false
  /** The index of the mode that the log has shown last */
  #modeIndexShown: number | null = null

  constructor(
    log: TestVariantsRunOptions['log'],
    clockTime: IClockTime,
    stats: TestStats,
    modeSource: ModeSource,
    abortRun: (error: unknown) => void,
  ) {
    this.#options = resolveLogOptions(log)
    this.#clockTime = clockTime
    this.#stats = stats
    this.#modeSource = modeSource
    this.#abortRun = abortRun
    this.#timeStart = clockTime.value()
    this.#memoryStart = getMemoryUsage()
    this.#memoryIntervalStart = this.#memoryStart
  }

  /** Gives the text of a value as the messages of the log show it */
  get format(): TestVariantsLogFormat {
    return this.#options.format
  }

  logReplaySkipped(file: string): void {
    if (this.#options.replay) {
      this.#write(
        'replay',
        `replay skipped, args not in template; file: ${file}`,
      )
    }
  }

  /** Tells which args of its variant the file lacks, if there are any, and which values they have got */
  logReplayMissingArgs(file: string, savedArgs: Obj, args: Obj): void {
    if (this.#options.replay) {
      const missingArgs = Object.entries(args).filter(
        // An arg with the value undefined is no missing one, because JSON leaves it out of the file
        ([name, value]) =>
          value !== undefined && getOwnValue(savedArgs, name) === undefined,
      )
      if (missingArgs.length > 0) {
        const text = this.#options.format(Object.fromEntries(missingArgs))
        this.#write(
          'replay',
          `replay, missing args get the first values of their templates; file: ${file}; args: ${text}`,
        )
      }
    }
  }

  /** Tells how many of all files have a variant that the replay tests */
  logReplayStart(testedCount: number, filesCount: number): void {
    if (this.#options.replay) {
      this.#isReplay = true
      this.#beginInterval()
      this.#write(
        'replay',
        `replay, files: ${testedCount}/${filesCount}${formatMemory(this.#memoryIntervalStart)}`,
      )
    }
  }

  /** Tells that the modes of the run begin. If there was a replay, also tells that it has ended */
  logStart(): void {
    this.#hasStarted = true
    if (this.#isReplay) {
      this.#isReplay = false
      this.#write('replay', `replay end, ${this.#formatTotal()}`)
    }
    this.#beginInterval()
    if (this.#options.start) {
      this.#write('start', `start${formatMemory(this.#memoryIntervalStart)}`)
    }
  }

  /** Writes the mode that has the turn, unless the last message about a mode has shown the same one */
  logMode(): void {
    const { mode, modeIndex } = this.#modeSource
    if (this.#options.modeChange && modeIndex !== this.#modeIndexShown) {
      this.#modeIndexShown = modeIndex
      this.#write('modeChange', formatModeConfig(mode, modeIndex))
    }
  }

  /** Ends the progress messages, which come after each interval until then. Call it also when an error ends the run */
  stopProgress(): void {
    this.#clockTime.clearTimeout(this.#progressTimer)
  }

  /** Tells that the run has come to its end. Without logStart before, an error in the replay has ended it, as the log says */
  logEnd(): void {
    if (this.#options.completed && this.#hasStarted) {
      this.#write('completed', `end, ${this.#formatTotal()}`)
    }
  }

  /** Writes the error of a failed test. `tests` is the index of the test */
  logTestError(args: unknown, tests: number, error: unknown): void {
    if (this.#options.error) {
      const { format } = this.#options
      this.#write(
        'error',
        `${formatErrorVariant(args, tests, format)}\n${format(error)}`,
      )
    }
  }

  /** Tells into which file the run has saved the variant of a failed test */
  logVariantSaved(file: string): void {
    if (this.#options.error) {
      this.#write('error', `error variant saved; file: ${file}`)
    }
  }

  /** Tells which file holds the saved variant whose test has failed */
  logSavedVariantFailed(file: string): void {
    if (this.#options.error) {
      this.#write('error', `error variant is a saved one; file: ${file}`)
    }
  }

  /** Writes any other error, after a text that says where it comes from, and a value that helps to find its cause */
  logError(text: string, value: unknown, error: unknown): void {
    if (this.#options.error) {
      const { format } = this.#options
      this.#write('error', `${text}: ${format(value)}\n${format(error)}`)
    }
  }

  /** Writes a text that serves only to debug this library */
  logDebug(text: string): void {
    if (this.#options.debug) {
      this.#write('debug', text)
    }
  }

  #beginInterval(): void {
    this.stopProgress()
    this.#memoryIntervalStart = getMemoryUsage()
    this.#testsIntervalStart = this.#stats.tests
    const { progress } = this.#options
    if (progress) {
      // The option can be Infinity
      const interval = Math.min(progress, TIMEOUT_MAXIMUM)
      const timer = this.#clockTime.setTimeout(() => {
        try {
          this.#logProgress(interval)
        } catch (error) {
          // The options func and format are functions of the user, so they can throw. The callback of a timer has no caller
          // that would catch their error, and the run would go on without it
          this.#abortRun(error)
        }
      }, interval) as ProgressTimer
      // A test framework can give up a test that never ends. In Node.js, the timer would then keep the process running
      timer.unref?.()
      this.#progressTimer = timer
    }
  }

  /** Call at the end of an interval of this many milliseconds */
  #logProgress(interval: number): void {
    const memoryPrev = this.#memoryIntervalStart
    const testsPrev = this.#testsIntervalStart
    this.#beginInterval()
    const stats = this.#formatStats(this.#memoryIntervalStart, memoryPrev)
    if (this.#isReplay) {
      this.#write('progress', `replay, ${stats}`)
    } else {
      this.logMode()
      this.#write('progress', stats)
    }
    this.#logLongTest(testsPrev, interval)
  }

  /**
   * Names the test that has started first among the running ones, if it has run for the whole interval, so that the log
   * tells which test hangs. testsPrev is the count of the tests that have started before the interval. Each test is named
   * only once, and at most one after each interval, because otherwise a run of many slow tests would fill the log with them
   */
  #logLongTest(testsPrev: number, interval: number): void {
    const longTest = this.#stats.runningTests.findFirst(this.#namedTestsEnd)
    if (longTest && longTest.index < testsPrev) {
      this.#namedTestsEnd = longTest.index + 1
      this.#write(
        'progress',
        formatLongTest(longTest, interval, this.#options.format),
      )
    }
  }

  /** The tests since the start of the run, and the memory with its change since then */
  #formatTotal(): string {
    return this.#formatStats(getMemoryUsage(), this.#memoryStart)
  }

  #formatStats(memory: number | null, memoryPrev: number | null): string {
    const { tests, maxTestDuration, iterationsAsync } = this.#stats
    const time = this.#clockTime.value() - this.#timeStart
    return `${formatTestStats(tests, time, maxTestDuration, iterationsAsync)}${formatMemory(memory, memoryPrev)}`
  }

  #write(type: TestVariantsLogType, text: string): void {
    this.#options.func(type, `${LOG_PREFIX} ${text}`)
  }
}
