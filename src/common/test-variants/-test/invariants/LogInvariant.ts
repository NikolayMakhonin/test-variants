import { type ClockMock, formatAny } from '@flemist/simple-utils'
import { formatTestStats } from '../../log/format'
import type {
  TestErrorEvent,
  ModeChangeEvent,
  TestVariantsLogType,
} from '../../types'
import { LOG_OPTIONS_DEFAULT } from '../constants'
import type { CallbackName } from '../generators/generateCallbackTypes'
import type { TestCase } from '../generators/generateTestCase'
import type { LogOptions, TestArgs } from '../types'

/** What the messages say of the tests of the run, also of those of the saved variants */
export type TestStats = {
  /** The count of the tests that have begun */
  tests: number
  /** How long the run has taken, in milliseconds */
  time: number
  /** The sum of the async iterations of the passed tests */
  iterationsAsync: number
}

type CallbackError = {
  name: CallbackName
  error: Error
}

/** The last message about the replay. A run that ends in the replay does not write it */
const REPLAY_END = 'replay end, '

/**
 * Checks the messages in the log of a run: which of them come and at which moment, and what they say of its tests, modes,
 * and errors. The replay is what a run does before its first mode: it tests the saved variants
 */
export class LogInvariant {
  private readonly _options: LogOptions
  private readonly _clock: ClockMock
  /** The types of the messages that have come, in their order */
  private readonly _types: TestVariantsLogType[] = []
  /** The messages about failed tests whose error onError has not got yet */
  private readonly _errorMessages: string[] = []
  /** The errors of callbacks that no message has shown yet */
  private readonly _callbackErrors: CallbackError[] = []
  /** The last mode that has begun, as long as the log has shown another one last */
  private _modeNotShown: ModeChangeEvent | null = null
  private _modeIndexShown: number | null = null
  private _hasModeChangeError = false
  /** What the messages about the replay should say, in their order. A message that has come is removed */
  private readonly _replayTexts: string[] = []
  /** Whether no mode has begun yet */
  private _isReplay = true
  private readonly _progressInterval: false | number
  /**
   * When the last progress message has come. Before the first one, when its interval has begun: with the replay, and anew
   * with the first mode. It is null while no interval runs, as in a replay whose messages are off
   */
  private _timeProgress: number | null = null

  constructor({ logOptions, savedVariants }: TestCase, clock: ClockMock) {
    this._options = logOptions
    this._clock = clock
    this._progressInterval = logOptions.progress ?? LOG_OPTIONS_DEFAULT.progress
    if (this._isEnabled('replay')) {
      const skipped = savedVariants.filter(o => o.variantIndex < 0)
      this._replayTexts = skipped.map(
        o => `replay skipped, args not in template; file: ${o.location}`,
      )
      const testedCount = savedVariants.length - skipped.length
      if (testedCount > 0) {
        this._replayTexts.push(
          `replay, files: ${testedCount}/${savedVariants.length}`,
          REPLAY_END,
        )
      }
    }
  }

  /** Call when onModeChange begins */
  onModeChange(event: ModeChangeEvent): void {
    if (this._isReplay) {
      this._checkReplay(true)
      this._checkProgress()
      this._isReplay = false
      this._timeProgress = this._clock.time.value()
    }
    this._checkFirstMode()
    this._modeNotShown = event.modeIndex === this._modeIndexShown ? null : event
  }

  /** Call when the run has picked the args of the next test */
  onTest(): void {
    if (this._isReplay) {
      this._checkReplay(false)
    }
    this._checkFirstMode()
    this._checkProgress()
  }

  /** Call when onError begins */
  onError({ error, tests }: TestErrorEvent<TestArgs>): void {
    if (!this._isEnabled('error')) {
      return
    }
    const message = this._takeErrorMessage(tests)
    if (!message?.includes((error as Error).message)) {
      throw new Error(
        `[test][LogInvariant] onError gets ${formatAny(error)} of the test ${tests}; expected before it: a message about this error; the message about this test: ${formatAny(message)}`,
      )
    }
  }

  /** Call before a callback of a test throws the error. tests is the index of the test */
  onCallbackError(name: CallbackName, error: Error, tests: number): void {
    this._callbackErrors.push({ name, error })
    if (name === 'onEnd') {
      // If the test has failed too, onError does not get its error
      this._takeErrorMessage(tests)
    }
  }

  /** Call before onModeChange throws the error. A message then shows the mode only if a test still runs for long enough */
  onModeChangeError(error: Error): void {
    this._callbackErrors.push({ name: 'onModeChange', error })
    this._hasModeChangeError = true
  }

  /** Call for each message, with what it should say of the tests if it shows them */
  onLog(type: TestVariantsLogType, message: string, stats: TestStats): void {
    if (!this._isExpected(type)) {
      throw new Error(
        `[test][LogInvariant] unexpected message of the type ${type}: ${message}; types of the messages before: ${this._types.join(', ')}; options of the log: ${formatAny(this._options)}`,
      )
    }
    switch (type) {
      case 'replay':
        this._onReplayShown(message, stats)
        break
      case 'modeChange':
        this._onModeShown(message)
        break
      case 'progress':
        this._onProgress(message, stats)
        break
      case 'completed':
        checkTestStats(message, stats)
        break
      case 'error':
        this._onErrorShown(message)
        break
      default:
    }
    this._types.push(type)
  }

  /** Call after the end of the run. isCompletedSkipped says whether it has ended before the message about its end */
  validateFinal(isCompletedSkipped: boolean): void {
    if (this._isReplay) {
      this._checkReplay(false)
    }
    if (!this._hasModeChangeError) {
      this._checkFirstMode()
    }
    this._checkProgress()
    const types = this._types
    const isCompletedWrong =
      this._isEnabled('completed') &&
      types.includes('completed') === isCompletedSkipped
    const isErrorMissing =
      this._isEnabled('error') && this._callbackErrors.length > 0
    if (isCompletedWrong || isErrorMissing || this._errorMessages.length > 0) {
      throw new Error(
        `[test][LogInvariant] at the end of the run, the types of the messages are: ${types.join(', ')}; whether the message about the end should be missing: ${isCompletedSkipped}; errors of callbacks that no message has shown: ${formatAny(this._callbackErrors)}; messages about errors that onError has not got: ${formatAny(this._errorMessages)}; options of the log: ${formatAny(this._options)}`,
      )
    }
  }

  /** Gives the message about the failed test, which then no longer waits for onError */
  private _takeErrorMessage(tests: number): string | undefined {
    const messages = this._errorMessages
    const index = messages.findIndex(o => o.includes(`\ntests: ${tests}\n`))
    return index < 0 ? undefined : messages.splice(index, 1)[0]
  }

  /** Whether the log shows messages of this type. An option that is left out has its default */
  private _isEnabled(type: TestVariantsLogType): boolean {
    return !!(this._options[type] ?? LOG_OPTIONS_DEFAULT[type])
  }

  /** Whether a message of this type can come after the messages that have come */
  private _isExpected(type: TestVariantsLogType): boolean {
    if (!this._isEnabled(type) || this._types.includes('completed')) {
      return false
    }
    if (!this._isReplay) {
      return type !== 'replay' && type !== 'start'
    }
    // The message about the start comes once, after the replay and before the first mode
    return (
      ['replay', 'progress', 'error', 'start'].includes(type) &&
      !this._types.includes('start') &&
      (type !== 'start' || this._replayTexts.length === 0)
    )
  }

  /** Checks a message about the replay by the next text of the list */
  private _onReplayShown(message: string, stats: TestStats): void {
    const text = this._replayTexts.shift()
    if (text == null || !message.includes(text)) {
      throw new Error(
        `[test][LogInvariant] the message about the replay says: ${message}; expected in it: ${formatAny(text)}`,
      )
    }
    if (text === REPLAY_END) {
      checkTestStats(message, stats)
    } else {
      // All messages but the last one come at the moment when the interval of the progress messages begins
      this._timeProgress = this._clock.time.value()
    }
  }

  /** Sorts a message about an error: it shows the error of a callback, or tells of a failed test */
  private _onErrorShown(message: string): void {
    const errors = this._callbackErrors
    const index = errors.findIndex(
      ({ name, error }) =>
        message.includes(`error in ${name}: `) &&
        message.includes(error.message),
    )
    if (index < 0) {
      this._errorMessages.push(message)
    } else {
      errors.splice(index, 1)
    }
  }

  /** Checks a message about a mode. The first mode is shown at once, and a later one with the next progress message */
  private _onModeShown(message: string): void {
    const event = this._modeNotShown
    const isInTime =
      !this._types.includes('modeChange') || this._isProgressDue()
    if (
      event == null ||
      !isInTime ||
      !message.includes(`mode[${event.modeIndex}]: ${event.mode.mode}`)
    ) {
      throw new Error(
        `[test][LogInvariant] the message shows a mode: ${message}; the last mode that has begun and is not shown yet: ${formatAny(event)}; whether it should be shown now: ${isInTime}`,
      )
    }
    this._modeNotShown = null
    this._modeIndexShown = event.modeIndex
  }

  /** Checks a progress message. The last mode that has begun is shown before it */
  private _onProgress(message: string, stats: TestStats): void {
    const isModeMissing =
      this._isEnabled('modeChange') && this._modeNotShown != null
    const isReplayShown = message.includes('replay, ')
    if (
      !this._isProgressDue() ||
      isModeMissing ||
      isReplayShown !== this._isReplay
    ) {
      throw new Error(
        `[test][LogInvariant] a progress message comes ${this._getTimeSinceProgress()} ms after the last one: ${message}; whether the replay goes on: ${this._isReplay}; the mode that is not shown yet: ${formatAny(this._modeNotShown)}; options of the log: ${formatAny(this._options)}`,
      )
    }
    checkTestStats(message, stats)
    this._timeProgress = this._clock.time.value()
  }

  /**
   * Checks that the message about the start of the run comes after the replay, and which messages about the replay have
   * come: all of them after its end, and before it all but the last one
   */
  private _checkReplay(hasEnded: boolean): void {
    const isStartWrong =
      this._isEnabled('start') && this._types.includes('start') !== hasEnded
    const isReplayWrong =
      this._isEnabled('replay') &&
      this._replayTexts.length !== (hasEnded ? 0 : 1)
    if (isStartWrong || isReplayWrong) {
      throw new Error(
        `[test][LogInvariant] the types of the messages are: ${this._types.join(', ')}; whether the replay has ended: ${hasEnded}; the messages about it that have not come: ${formatAny(this._replayTexts)}; options of the log: ${formatAny(this._options)}`,
      )
    }
  }

  /** Checks that a message has shown the first mode, which should come right after its onModeChange */
  private _checkFirstMode(): void {
    if (
      this._isEnabled('modeChange') &&
      this._modeNotShown != null &&
      !this._types.includes('modeChange')
    ) {
      throw new Error(
        `[test][LogInvariant] no message has shown the first mode: ${formatAny(this._modeNotShown)}`,
      )
    }
  }

  /** Checks that no progress message is missing. Each comes as soon as its interval ends, also while a test runs */
  private _checkProgress(): void {
    const time = this._getTimeSinceProgress()
    if (
      this._progressInterval &&
      time != null &&
      time >= this._progressInterval
    ) {
      throw new Error(
        `[test][LogInvariant] the last progress message has come ${time} ms ago; expected: a new one after ${this._progressInterval} ms`,
      )
    }
  }

  /** Whether the interval of the progress messages ends at this moment */
  private _isProgressDue(): boolean {
    return (
      !!this._progressInterval &&
      this._getTimeSinceProgress() === this._progressInterval
    )
  }

  /** How many milliseconds ago the interval of the progress messages has begun, or null while no interval runs */
  private _getTimeSinceProgress(): number | null {
    return this._timeProgress == null
      ? null
      : this._clock.time.value() - this._timeProgress
  }
}

/** Checks what a message about the progress or the end of the run says of its tests */
function checkTestStats(message: string, stats: TestStats): void {
  const { tests, time, iterationsAsync } = stats
  // The text shows the longest duration of a test between these two. It is not compared, because the run learns of the end of
  // an interrupted test only after a message that comes at the same moment
  const [testsText, , asyncText] = formatTestStats(
    tests,
    time,
    0,
    iterationsAsync,
  ).split(', ')
  if (
    !message.includes(testsText) ||
    !message.split(', ').includes(asyncText)
  ) {
    throw new Error(
      `[test][LogInvariant] the message says: ${message}; expected in it: ${testsText} and ${asyncText}`,
    )
  }
}
