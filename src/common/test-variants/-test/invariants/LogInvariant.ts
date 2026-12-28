import { type ClockMock, formatAny } from '@flemist/simple-utils'
import type {
  TestErrorEvent,
  ModeChangeEvent,
  TestVariantsLogType,
} from '../../types'
import { LOG_OPTIONS_DEFAULT } from '../constants'
import type { CallbackName } from '../generators/generateCallbackTypes'
import type { LogOptions, TestArgs } from '../types'

type CallbackError = {
  name: CallbackName
  error: Error
}

/**
 * Checks the messages in the log of a run: which of them come and at which moment, and what they say of its tests, modes,
 * and errors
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
  private readonly _progressInterval: false | number
  /** When the last progress message has come. Before the first one, when the run has begun */
  private _timeProgress: number

  constructor(options: LogOptions, clock: ClockMock) {
    this._options = options
    this._clock = clock
    this._progressInterval = options.progress ?? LOG_OPTIONS_DEFAULT.progress
    this._timeProgress = clock.time.value()
  }

  /** Call when onModeChange begins */
  onModeChange(event: ModeChangeEvent): void {
    this._checkFirstMode()
    this._modeNotShown = event.modeIndex === this._modeIndexShown ? null : event
  }

  /** Call when the run has picked the args of the next test */
  onTest(): void {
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

  /** Call for each message. tests is the count of the tests that have begun */
  onLog(type: TestVariantsLogType, message: string, tests: number): void {
    if (!this._isExpected(type)) {
      throw new Error(
        `[test][LogInvariant] unexpected message of the type ${type}: ${message}; types of the messages before: ${this._types.join(', ')}; options of the log: ${formatAny(this._options)}`,
      )
    }
    switch (type) {
      case 'modeChange':
        this._onModeShown(message)
        break
      case 'progress':
        this._onProgress(message, tests)
        break
      case 'completed':
        checkTests(message, tests)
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
    if (!this._hasModeChangeError) {
      this._checkFirstMode()
    }
    this._checkProgress()
    const types = this._types
    const isStartMissing = this._isEnabled('start') && types.length === 0
    const isCompletedWrong =
      this._isEnabled('completed') &&
      types.includes('completed') === isCompletedSkipped
    const isErrorMissing =
      this._isEnabled('error') && this._callbackErrors.length > 0
    if (
      isStartMissing ||
      isCompletedWrong ||
      isErrorMissing ||
      this._errorMessages.length > 0
    ) {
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
    const types = this._types
    return (
      this._isEnabled(type) &&
      // The run has no saved variants to replay
      type !== 'replay' &&
      !types.includes('completed') &&
      // The message about the start comes once, before all others
      (!this._isEnabled('start') || (type === 'start') === (types.length === 0))
    )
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
  private _onProgress(message: string, tests: number): void {
    const isModeMissing =
      this._isEnabled('modeChange') && this._modeNotShown != null
    if (!this._isProgressDue() || isModeMissing) {
      throw new Error(
        `[test][LogInvariant] a progress message comes ${this._clock.time.value() - this._timeProgress} ms after the last one: ${message}; the mode that is not shown yet: ${formatAny(this._modeNotShown)}; options of the log: ${formatAny(this._options)}`,
      )
    }
    checkTests(message, tests)
    this._timeProgress = this._clock.time.value()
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
    const time = this._clock.time.value() - this._timeProgress
    if (this._progressInterval && time >= this._progressInterval) {
      throw new Error(
        `[test][LogInvariant] the last progress message has come ${time} ms ago; expected: a new one after ${this._progressInterval} ms`,
      )
    }
  }

  /** Whether the interval of the progress messages ends at this moment */
  private _isProgressDue(): boolean {
    const time = this._clock.time.value() - this._timeProgress
    return !!this._progressInterval && time === this._progressInterval
  }
}

/** Checks the count of tests in a message about the progress or the end of the run */
function checkTests(message: string, tests: number): void {
  if (!message.includes(`tests: ${tests} (`)) {
    throw new Error(
      `[test][LogInvariant] the message says: ${message}; expected in it: tests: ${tests}`,
    )
  }
}
