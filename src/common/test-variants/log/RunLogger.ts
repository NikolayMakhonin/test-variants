import {
  type IClockTime,
  type Obj,
  TIMEOUT_MAXIMUM,
} from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { RunState } from '../run/createRunState'
import type {
  TestVariantsLogFormat,
  TestVariantsLogType,
  TestVariantsRunOptions,
} from '../types'
import {
  formatErrorVariant,
  formatMemory,
  formatModeConfig,
  formatTestStats,
  LOG_PREFIX,
} from './format'
import { getMemoryUsage } from './getMemoryUsage'
import { type LogOptionsResolved, resolveLogOptions } from './resolveLogOptions'

/** What the messages show about the tests that have run. The run changes these values while it goes on */
type TestStats = Pick<RunState, 'tests' | 'maxTestDuration' | 'iterationsAsync'>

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
  readonly #timeStart: number
  readonly #memoryStart: number | null
  /** Ends the interval until the next progress message */
  #progressTimer: ProgressTimer | null = null
  /** The memory at the start of this interval */
  #memoryIntervalStart: number | null
  #isReplay = false
  /** The index of the mode that the log has shown last */
  #modeIndexShown: number | null = null

  constructor(
    log: TestVariantsRunOptions['log'],
    clockTime: IClockTime,
    stats: TestStats,
    modeSource: ModeSource,
  ) {
    this.#options = resolveLogOptions(log)
    this.#clockTime = clockTime
    this.#stats = stats
    this.#modeSource = modeSource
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

  logEnd(): void {
    if (this.#options.completed) {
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
    const { progress } = this.#options
    if (progress) {
      const timer = this.#clockTime.setTimeout(
        () => {
          this.#logProgress()
        },
        // The option can be Infinity
        Math.min(progress, TIMEOUT_MAXIMUM),
      ) as ProgressTimer
      // A test framework can give up a test that never ends. In Node.js, the timer would then keep the process running
      timer.unref?.()
      this.#progressTimer = timer
    }
  }

  #logProgress(): void {
    const memoryPrev = this.#memoryIntervalStart
    this.#beginInterval()
    const stats = this.#formatStats(this.#memoryIntervalStart, memoryPrev)
    if (this.#isReplay) {
      this.#write('progress', `replay, ${stats}`)
    } else {
      this.logMode()
      this.#write('progress', stats)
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
