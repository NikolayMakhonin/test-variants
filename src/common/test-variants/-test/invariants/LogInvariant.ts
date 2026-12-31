import { type ClockMock, formatAny } from '@flemist/simple-utils'
import { formatLongTest, formatTestStats } from '../../log/format'
import type {
  TestErrorEvent,
  ModeChangeEvent,
  TestVariantsLogType,
} from '../../types'
import { LOG_OPTIONS_DEFAULT } from '../constants'
import type { TestCase } from '../generators/generateTestCase'
import type { LogOptions, RunningTest, TestArgs } from '../types'

/** What the messages say of the tests of the run, also of those of the saved variants */
export type TestStats = {
  /** The count of the tests that have begun */
  tests: number
  /** How long the run has taken, in milliseconds */
  time: number
  /** The sum of the async iterations of the passed tests */
  iterationsAsync: number
  /** The tests that run now, in the order of their starts */
  runningTests: readonly RunningTest[]
}

/** An error that a callback or a save throws */
type StepError = {
  /** The name of the callback, or of the option of the save, which the message about the error shows */
  name: string
  /** The index of the test, or null for onModeChange */
  tests: number | null
  error: Error
}

/** A message about a failed test */
type ErrorMessage = {
  text: string
  /** Whether onError should still get the error of the test */
  isOnErrorNeeded: boolean
}

/** The last message about the replay. A run that ends in the replay does not write it */
const REPLAY_END = 'replay end, '

/**
 * Checks the messages in the log of a run: which of them come and at which moment, and what they say of its tests, modes,
 * and errors. The replay is what a run does before its first mode: it tests the saved variants
 */
export class LogInvariant {
  /** Whether no message should come, because an error about args without a template ends the run at its start */
  readonly #isSilent: boolean
  readonly #options: LogOptions
  readonly #clock: ClockMock
  /** The types of the messages that have come, in their order */
  readonly #types: TestVariantsLogType[] = []
  /** The messages about failed tests, in their order */
  readonly #errorMessages: ErrorMessage[] = []
  /** The errors of callbacks and of saves that no message has shown yet */
  readonly #stepErrors: StepError[] = []
  /** The indexes of the tests that a message about such an error has shown */
  readonly #shownStepErrors = new Set<number | null>()
  /** What the messages about the files of failed variants should say. A message that has come is removed */
  readonly #fileTexts: string[] = []
  /** The last mode that has begun, as long as the log has shown another one last */
  #modeNotShown: ModeChangeEvent | null = null
  #modeIndexShown: number | null = null
  #hasModeChangeError = false
  /** What the messages about the replay should say, in their order. A message that has come is removed */
  readonly #replayTexts: string[] = []
  /** Whether no mode has begun yet */
  #isReplay = true
  readonly #progressInterval: false | number
  /**
   * When the last progress message has come. Before the first one, when its interval has begun: with the replay, and anew
   * with the first mode. It is null while no interval runs, as in a replay whose messages are off
   */
  #timeLastProgress: number | null = null
  /** The count of the tests that have started before this interval */
  #testsIntervalStart = 0
  /**
   * The tests that the next message can name, because they have run for a whole interval. It should name the first one that
   * still runs, which nothing shows for a test that is not certain. Only the last test of the list can be certain
   */
  #longTests: readonly RunningTest[] = []
  /** Messages have named all running tests with an index below this one */
  #namedTestsEnd = 0

  constructor(testCase: TestCase, clock: ClockMock) {
    const { logOptions, argsWithoutTemplate } = testCase
    this.#options = logOptions
    this.#clock = clock
    this.#progressInterval = logOptions.progress ?? LOG_OPTIONS_DEFAULT.progress
    this.#isSilent = argsWithoutTemplate.length > 0
    if (this.#isEnabled('replay')) {
      this.#replayTexts = getReplayTexts(testCase)
    }
  }

  /** Call when onModeChange begins */
  onModeChange(event: ModeChangeEvent): void {
    if (this.#isReplay) {
      this.#checkReplay(true)
      this.#checkProgress()
      this.#isReplay = false
      this.#timeLastProgress = this.#clock.time.value()
      this.#testsIntervalStart = event.tests
    }
    this.#checkFirstMode()
    this.#modeNotShown = event.modeIndex === this.#modeIndexShown ? null : event
  }

  /** Call when the run has picked the args of the next test */
  onPick(): void {
    if (this.#isReplay) {
      this.#checkReplay(false)
    }
    this.#checkFirstMode()
    this.#checkProgress()
  }

  /** Call when onError begins */
  onError({ error, tests }: TestErrorEvent<TestArgs>): void {
    if (!this.#isEnabled('error')) {
      return
    }
    const message = this.#findErrorMessage(tests)
    if (!message?.text.includes((error as Error).message)) {
      throw new Error(
        `[test][LogInvariant] onError gets ${formatAny(error)} of the test ${tests}; expected before it: a message about this error; the message about this test: ${formatAny(message)}`,
      )
    }
    message.isOnErrorNeeded = false
  }

  /**
   * Call before a callback of a test or the save of its variant throws the error. `name` is that of the callback, or of the
   * option of the save, and `tests` the index of the test
   */
  onStepError(name: string, tests: number, error: Error): void {
    this.#stepErrors.push({ name, tests, error })
  }

  /**
   * Call before onModeChange throws the error. If this ends the run, a message shows the mode only if a test still runs for
   * long enough. After an abort of the run, the error does not end it, but is only logged
   */
  onModeChangeError(error: Error, doesEndRun: boolean): void {
    this.#stepErrors.push({ name: 'onModeChange', tests: null, error })
    this.#hasModeChangeError = doesEndRun
  }

  /**
   * Call when the run begins to save the variant of a failed test. A message should have shown the error before, because the
   * save can last or fail
   */
  onSaveStart(tests: number): void {
    const isShown =
      this.#shownStepErrors.has(tests) || this.#findErrorMessage(tests) != null
    if (this.#isEnabled('error') && !isShown) {
      throw new Error(
        `[test][LogInvariant] the run saves the variant of the test ${tests}; expected before it: a message about the error of this test`,
      )
    }
  }

  /** Call when the save of a failed variant ends, with the location that the store gives */
  onSaveEnd(location: string): void {
    this.#expectFile(`error variant saved; file: ${location}`)
  }

  /** Call when the run gets the error of a saved variant, with the place of this variant in the store */
  onSavedVariantError(location: string): void {
    this.#expectFile(`error variant is a saved one; file: ${location}`)
  }

  /** Call for each message, with what it should say of the tests if it shows them */
  onLog(type: TestVariantsLogType, message: string, stats: TestStats): void {
    if (!this.#isExpected(type)) {
      throw new Error(
        `[test][LogInvariant] unexpected message of the type ${type}: ${message}; types of the messages before: ${this.#types.join(', ')}; options of the log: ${formatAny(this.#options)}`,
      )
    }
    switch (type) {
      case 'replay':
        this.#onReplayShown(message, stats)
        break
      case 'modeChange':
        this.#onModeShown(message)
        break
      case 'progress':
        if (this.#longTests.length > 0 && message.includes('still running')) {
          this.#onLongTestShown(message)
        } else {
          this.#onProgressShown(message, stats)
        }
        break
      case 'completed':
        checkTestStats(message, stats)
        break
      case 'error':
        this.#onErrorShown(message)
        break
      default:
    }
    this.#types.push(type)
  }

  /**
   * Call after the end of the run. isCompletedSkipped says whether it has ended before the message about its end, and
   * timeLastEvent is the time of the clock when the run has shown something last
   */
  onRunEnd(isCompletedSkipped: boolean, timeLastEvent: number): void {
    if (this.#isReplay) {
      this.#checkReplay(false)
    }
    if (!this.#hasModeChangeError) {
      this.#checkFirstMode()
    }
    this.#checkProgress(timeLastEvent)
    const types = this.#types
    const isCompletedWrong =
      this.#isEnabled('completed') &&
      types.includes('completed') === isCompletedSkipped
    const isErrorMissing =
      this.#isEnabled('error') && this.#stepErrors.length > 0
    const errorMessages = this.#errorMessages.filter(o => o.isOnErrorNeeded)
    if (
      isCompletedWrong ||
      isErrorMissing ||
      errorMessages.length > 0 ||
      this.#fileTexts.length > 0
    ) {
      throw new Error(
        `[test][LogInvariant] at the end of the run, the types of the messages are: ${types.join(', ')}; whether the message about the end should be missing: ${isCompletedSkipped}; errors of callbacks and saves that no message has shown: ${formatAny(this.#stepErrors)}; messages about errors that onError has not got: ${formatAny(errorMessages)}; messages about files that have not come: ${formatAny(this.#fileTexts)}; options of the log: ${formatAny(this.#options)}`,
      )
    }
  }

  /** Finds the message about the failed test by the index of this test */
  #findErrorMessage(tests: number): ErrorMessage | undefined {
    return this.#errorMessages.find(o => o.text.includes(`\ntests: ${tests}\n`))
  }

  /** Whether the log shows messages of this type. An option that is left out has its default */
  #isEnabled(type: TestVariantsLogType): boolean {
    return (
      !this.#isSilent && !!(this.#options[type] ?? LOG_OPTIONS_DEFAULT[type])
    )
  }

  /** Whether a message of this type can come after the messages that have come */
  #isExpected(type: TestVariantsLogType): boolean {
    if (
      !this.#isEnabled(type) ||
      this.#types.includes('completed') ||
      (this.#isLongTestNeeded() && type !== 'progress')
    ) {
      return false
    }
    if (!this.#isReplay) {
      return type !== 'replay' && type !== 'start'
    }
    // The message about the start comes once, after the replay and before the first mode
    return (
      ['replay', 'progress', 'error', 'debug', 'start'].includes(type) &&
      !this.#types.includes('start') &&
      (type !== 'start' || this.#replayTexts.length === 0)
    )
  }

  /** Checks a message about the replay by the next text of the list */
  #onReplayShown(message: string, stats: TestStats): void {
    const text = this.#replayTexts.shift()
    if (text == null || !message.includes(text)) {
      throw new Error(
        `[test][LogInvariant] the message about the replay says: ${message}; expected in it: ${formatAny(text)}`,
      )
    }
    if (text === REPLAY_END) {
      checkTestStats(message, stats)
    } else {
      // All messages but the last one come at the moment when the interval of the progress messages begins
      this.#timeLastProgress = this.#clock.time.value()
    }
  }

  #expectFile(text: string): void {
    if (!this.#isEnabled('error')) {
      return
    }
    // The run writes the messages about a timeout before it aborts the signal of the test, by which the checks learn of it
    const index = this.#errorMessages.findIndex(o => o.text.endsWith(text))
    if (index < 0) {
      this.#fileTexts.push(text)
    } else {
      this.#errorMessages.splice(index, 1)
    }
  }

  /**
   * Sorts a message about an error: it tells the file of a failed variant, shows the error of a callback or of a save, or
   * tells of a failed test
   */
  #onErrorShown(message: string): void {
    const fileIndex = this.#fileTexts.findIndex(o => message.endsWith(o))
    if (fileIndex >= 0) {
      this.#fileTexts.splice(fileIndex, 1)
      return
    }
    const errors = this.#stepErrors
    const index = errors.findIndex(
      ({ name, error }) =>
        message.includes(`error in ${name}: `) &&
        message.includes(error.message),
    )
    if (index < 0) {
      this.#errorMessages.push({ text: message, isOnErrorNeeded: true })
    } else {
      this.#shownStepErrors.add(errors[index].tests)
      errors.splice(index, 1)
    }
  }

  /** Checks a message about a mode. The first mode is shown at once, and a later one with the next progress message */
  #onModeShown(message: string): void {
    const event = this.#modeNotShown
    const isInTime =
      !this.#types.includes('modeChange') || this.#isProgressDue()
    if (
      event == null ||
      !isInTime ||
      !message.includes(`mode[${event.modeIndex}]: ${event.mode.mode}`)
    ) {
      throw new Error(
        `[test][LogInvariant] the message shows a mode: ${message}; the last mode that has begun and is not shown yet: ${formatAny(event)}; whether it should be shown now: ${isInTime}`,
      )
    }
    this.#modeNotShown = null
    this.#modeIndexShown = event.modeIndex
  }

  /** Checks a progress message. The last mode that has begun is shown before it */
  #onProgressShown(message: string, stats: TestStats): void {
    this.#checkLongTest()
    const isModeMissing =
      this.#isEnabled('modeChange') && this.#modeNotShown != null
    const isReplayShown = message.includes('replay, ')
    if (
      !this.#isProgressDue() ||
      isModeMissing ||
      isReplayShown !== this.#isReplay
    ) {
      throw new Error(
        `[test][LogInvariant] a progress message comes ${this.#getTimeSinceProgress()} ms after the last one: ${message}; whether the replay goes on: ${this.#isReplay}; the mode that is not shown yet: ${formatAny(this.#modeNotShown)}; options of the log: ${formatAny(this.#options)}`,
      )
    }
    checkTestStats(message, stats)
    this.#timeLastProgress = this.#clock.time.value()
    const longTests = stats.runningTests.filter(
      o => o.tests >= this.#namedTestsEnd && o.tests < this.#testsIntervalStart,
    )
    const certainIndex = longTests.findIndex(o => o.isCertain)
    this.#longTests =
      certainIndex < 0 ? longTests : longTests.slice(0, certainIndex + 1)
    this.#testsIntervalStart = stats.tests
  }

  /** Checks the message that names a long test. It comes right after a progress message */
  #onLongTestShown(message: string): void {
    const longTest = this.#longTests.find(({ tests }) => {
      const [start, end] = formatLongTest(
        { index: tests, args: null, place: 0 },
        Number(this.#progressInterval),
        () => '',
      ).split('variant: ')
      return message.includes(start) && message.endsWith(end)
    })
    if (!longTest) {
      throw new Error(
        `[test][LogInvariant] a message after the one about the progress says: ${message}; expected: one that names one of the tests ${formatAny(this.#longTests)}`,
      )
    }
    this.#namedTestsEnd = longTest.tests + 1
    this.#longTests = []
  }

  /** Whether the next message has to name a long test */
  #isLongTestNeeded(): boolean {
    return this.#longTests.some(o => o.isCertain)
  }

  /** Checks that no message about a long test is missing. It comes right after a progress message, so no longer after this */
  #checkLongTest(): void {
    if (this.#isLongTestNeeded()) {
      throw new Error(
        `[test][LogInvariant] no message has named one of the tests ${formatAny(this.#longTests)}, which have run for a whole interval of the progress messages`,
      )
    }
    this.#longTests = []
  }

  /**
   * Checks that the message about the start of the run comes after the replay, and which messages about the replay have
   * come: all of them after its end, and before it all but the last one
   */
  #checkReplay(hasEnded: boolean): void {
    const isStartWrong =
      this.#isEnabled('start') && this.#types.includes('start') !== hasEnded
    const isReplayWrong =
      this.#isEnabled('replay') &&
      this.#replayTexts.length !== (hasEnded ? 0 : 1)
    if (isStartWrong || isReplayWrong) {
      throw new Error(
        `[test][LogInvariant] the types of the messages are: ${this.#types.join(', ')}; whether the replay has ended: ${hasEnded}; the messages about it that have not come: ${formatAny(this.#replayTexts)}; options of the log: ${formatAny(this.#options)}`,
      )
    }
  }

  /** Checks that a message has shown the first mode, which should come right after its onModeChange */
  #checkFirstMode(): void {
    if (
      this.#isEnabled('modeChange') &&
      this.#modeNotShown != null &&
      !this.#types.includes('modeChange')
    ) {
      throw new Error(
        `[test][LogInvariant] no message has shown the first mode: ${formatAny(this.#modeNotShown)}`,
      )
    }
  }

  /**
   * Checks that no progress message is missing. Each comes at the moment when its interval ends, also while a test runs.
   * At this very moment it can still be to come: a timer of the same moment that was set before the timer of the message
   * runs first, and if it ends a test, the run picks the next test before the message. So a message is missing only once
   * more than the interval has passed. The message that names a long test comes right after a progress message, so it is
   * missing at once
   */
  #checkProgress(time = this.#clock.time.value()): void {
    this.#checkLongTest()
    const timeLast = this.#timeLastProgress
    if (
      this.#progressInterval &&
      timeLast != null &&
      time - timeLast > this.#progressInterval
    ) {
      throw new Error(
        `[test][LogInvariant] the last progress message has come ${time - timeLast} ms ago; expected: a new one after ${this.#progressInterval} ms`,
      )
    }
  }

  /** Whether the interval of the progress messages ends at this moment */
  #isProgressDue(): boolean {
    return (
      !!this.#progressInterval &&
      this.#getTimeSinceProgress() === this.#progressInterval
    )
  }

  /** How many milliseconds ago the interval of the progress messages has begun, or null while no interval runs */
  #getTimeSinceProgress(): number | null {
    return this.#timeLastProgress == null
      ? null
      : this.#clock.time.value() - this.#timeLastProgress
  }
}

/**
 * Gives what the messages about the replay should say, in their order: those about single files, and then the first and the
 * last one of the replay
 */
function getReplayTexts({ variants, savedVariants }: TestCase): string[] {
  const texts: string[] = []
  let testedCount = 0
  for (const { args, location, variantIndex } of savedVariants) {
    if (variantIndex < 0) {
      texts.push(`replay skipped, args not in template; file: ${location}`)
      continue
    }
    testedCount++
    if (Object.keys(variants[variantIndex].args).some(o => !(o in args))) {
      texts.push(
        `replay, missing args get the first values of their templates; file: ${location}; args: `,
      )
    }
  }
  if (testedCount > 0) {
    texts.push(
      `replay, files: ${testedCount}/${savedVariants.length}`,
      REPLAY_END,
    )
  }
  return texts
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
