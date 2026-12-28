import type { IClockTime, Obj } from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { RunState } from '../run/createRunState'
import type { TestVariantsLogType } from '../types'
import { formatMemory, formatModeConfig, formatTestStats } from './format'
import { getMemoryUsage } from './getMemoryUsage'
import type { LogOptionsResolved } from './logOptions'

/** What the messages show about the tests that have run. The run changes these values while it goes on */
type TestStats = Pick<RunState, 'tests' | 'maxTestDuration' | 'iterationsAsync'>

/** Gives the mode that has the turn */
type ModeSource = Pick<VariantsIterator<Obj>, 'mode' | 'modeIndex'>

/**
 * Writes the messages about the course of a run, each of them only if its option is on. If there are saved variants, a run
 * begins with their replay, which tests them before all others
 */
export class RunLogger {
  readonly #options: LogOptionsResolved
  readonly #clockTime: IClockTime
  readonly #stats: TestStats
  readonly #modeSource: ModeSource
  readonly #timeStart: number
  readonly #memoryStart: number | null
  /** The time and the memory at the start of the interval that ends with the next progress message */
  #timeIntervalStart: number
  #memoryIntervalStart: number | null
  /** The index of the mode that the log has shown last */
  #modeIndexShown: number | null = null

  constructor(
    options: LogOptionsResolved,
    clockTime: IClockTime,
    stats: TestStats,
    modeSource: ModeSource,
  ) {
    this.#options = options
    this.#clockTime = clockTime
    this.#stats = stats
    this.#modeSource = modeSource
    this.#timeStart = clockTime.value()
    this.#memoryStart = getMemoryUsage()
    this.#timeIntervalStart = this.#timeStart
    this.#memoryIntervalStart = this.#memoryStart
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
    this.#beginInterval()
    if (this.#options.replay) {
      this.#write(
        'replay',
        `replay, files: ${testedCount}/${filesCount}${formatMemory(this.#memoryIntervalStart)}`,
      )
    }
  }

  /** Like logProgress, but for the tests of the replay */
  logReplayProgress(): void {
    if (this.#options.replay && this.#isProgressDue()) {
      this.#writeProgress('replay, ')
    }
  }

  logReplayEnd(): void {
    if (this.#options.replay) {
      this.#write('replay', `replay end, ${this.#formatTotal()}`)
    }
  }

  logStart(): void {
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

  /** Call before each test. Writes the progress if its interval has passed */
  logProgress(): void {
    if (this.#isProgressDue()) {
      this.logMode()
      this.#writeProgress('')
    }
  }

  logEnd(): void {
    if (this.#options.completed) {
      this.#write('completed', `end, ${this.#formatTotal()}`)
    }
  }

  #beginInterval(): void {
    this.#timeIntervalStart = this.#clockTime.value()
    this.#memoryIntervalStart = getMemoryUsage()
  }

  #isProgressDue(): boolean {
    const { progress } = this.#options
    return (
      !!progress &&
      this.#clockTime.value() - this.#timeIntervalStart >= progress
    )
  }

  #writeProgress(prefix: string): void {
    const memoryPrev = this.#memoryIntervalStart
    this.#beginInterval()
    this.#write(
      'progress',
      `${prefix}${this.#formatStats(this.#memoryIntervalStart, memoryPrev)}`,
    )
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
    this.#options.func(type, `[test-variants] ${text}`)
  }
}
