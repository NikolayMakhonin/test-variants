import {
  type ClockMock,
  compareJsonLike,
  formatAny,
  TimeoutError,
} from '@flemist/simple-utils'
import type {
  TestEndEvent,
  TestErrorEvent,
  TestIterations,
  TestStartEvent,
} from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isSameTimeout } from '../helpers/isSameTimeout'
import { isShallowEqual } from '../helpers/isShallowEqual'
import type { RunningTest, TestArgs, TestStep } from '../types'
import type { SaveExpectation } from './SavesInvariant'

type TestRecord = {
  /** What the next callback of the test should get. After the end of the test, it holds its result or its error too */
  event: TestEndEvent<TestArgs>
  /** The steps that have not ended yet, in their order */
  steps: TestStep[]
  /** Whether the first of these steps has begun */
  isStepRunning: boolean
  /** Whether the run can leave out the save of the variant */
  isSaveOptional: boolean
  /** When the last step has ended, or null before the first one has */
  timeStepEnd: number | null
  /** Whether the test itself still runs. The step `test` can end before it, when the timeout of the test fails it */
  isTestRunning: boolean
  /**
   * Until when the callbacks after the test wait for the test itself: until its end, but not longer than until the timeout
   * has passed twice. Before the test starts, there is nothing to wait for
   */
  timeWaitEnd: number
  /** Whether the test or a callback around it has failed, and the error counts as one of the variant */
  hasVariantError: boolean
  variantError: unknown
  /** Whether the test or a callback around it has failed, also if the error does not count */
  hasFailed: boolean
  /** The failed test that this one repeats, or null */
  failedRecord: TestRecord | null
  /** If this is such a failed test, the repeat that runs now, or null */
  repeat: TestRecord | null
  /** And how many of its repeats have ended */
  repeatsCount: number
}

/**
 * How many times a run repeats a failed test while the user stays in the debugger, by the comment of
 * dontPauseDebuggerOnError
 */
const REPEATS_MAX = 5

/**
 * Checks the callbacks of a run, the saves of its failed variants, and the repeats of a failed test for a user in the
 * debugger: that the steps of each test come in their order, each at the moment when the one before has ended, that each
 * callback gets the right event, and that the run waits for the promises of the callbacks and of the saves
 */
export class CallbacksInvariant {
  readonly #testCase: TestCase
  /** How many tests can run at the same time. Before the first mode, a run tests its saved variants one at a time */
  #parallelLimit = 1
  /** All tests that have begun, by their indexes */
  readonly #records = new Map<number, TestRecord>()
  /** Those of them that have steps left, in the order of their starts. The repeat of a failed test stands in its record */
  readonly #activeRecords = new Set<TestRecord>()
  #isModeChanging = false
  /** The reasons with which the run can have aborted the signals of its tests by now */
  readonly #abortReasons = new Set<unknown>()
  /** When each failed test that has steps left has failed */
  readonly #failureTimes = new Map<TestRecord, number>()
  readonly #clock: ClockMock

  constructor(testCase: TestCase, clock: ClockMock) {
    this.#testCase = testCase
    this.#clock = clock
  }

  /** The count of the tests that have begun and have steps left. A save that the run may leave out does not count as one */
  get activeCount(): number {
    let count = 0
    this.#activeRecords.forEach(record => {
      if (!isSavePending(record) || record.steps.length > 1) {
        count++
      }
    })
    return count
  }

  /**
   * The tests that the run counts as running ones, in the order of their starts: those of which a step runs, and an
   * interrupted test while the run waits for its end. Between two steps of any other test only microtasks run, so no timer
   * comes there
   */
  get runningTests(): RunningTest[] {
    const time = this.#clock.time.value()
    const result: RunningTest[] = []
    this.#activeRecords.forEach(record => {
      const { event, steps, isTestRunning, timeWaitEnd, repeat } = record
      const isTestStep = steps[0] === 'test'
      const isWaitedFor = isTestRunning && time <= timeWaitEnd
      // While a repeat runs, the failed test stands for it
      const { isStepRunning } = repeat ?? record
      if (isWaitedFor || (isStepRunning && !isTestStep)) {
        result.push({
          testIndex: event.testIndex,
          // Only after an abort of the run, the step of the test lasts until its timeout has passed twice. Nothing shows then
          // when the run gives the test up
          isCertain: !isTestStep || time < timeWaitEnd,
        })
      }
      // But after its failure, the run counts the repeat as a running test of its own too
      if (repeat?.hasFailed && isStepRunning) {
        result.push({ testIndex: repeat.event.testIndex, isCertain: true })
      }
    })
    return result.sort((a, b) => compareJsonLike(a.testIndex, b.testIndex))
  }

  /** The count of the tests that still go on. After the end of the run, the run has given all of them up */
  get leftTestsCount(): number {
    let count = 0
    this.#records.forEach(record => {
      if (record.isTestRunning) {
        count++
      }
    })
    return count
  }

  /** Whether the timeout of the test has failed it, while the test itself still goes on */
  isTestInterrupted(testIndex: number): boolean {
    const { isTestRunning, steps } = this.#getRecord(testIndex)
    return isTestRunning && steps[0] !== 'test'
  }

  /** Whether the run no longer waits for the end of the test. At the last moment of the wait, the test can still end first */
  isTestGivenUp(testIndex: number): boolean {
    return this.#clock.time.value() > this.#getRecord(testIndex).timeWaitEnd
  }

  /** Whether the save of the variant of this failed test runs now */
  isSaving(testIndex: number): boolean {
    const { isStepRunning, steps } = this.#getRecord(testIndex)
    return isStepRunning && steps[0] === 'save'
  }

  /**
   * Whether a test with these args repeats a failed one, because a user stays in the debugger. It is so from the last step of
   * the failed test on until the end of the last repeat
   */
  isRepeat(args: TestArgs): boolean {
    return this.#findRepeated(args) != null
  }

  /** The error of a failed test, or of a callback that has failed its variant. It is the object that the library has */
  getVariantError(testIndex: number): unknown {
    return this.#getRecord(testIndex).variantError
  }

  /** Whether the run can have aborted the signals of its tests with this reason by now */
  isAbortReason(reason: unknown): boolean {
    return this.#abortReasons.has(reason)
  }

  /** Call when a callback of a test begins, with the event that it gets */
  begin(step: TestStep, event: TestEndEvent<TestArgs>): void {
    const { testIndex } = event
    if (testIndex === this.#records.size) {
      this.#addRecord(event)
    }
    const record = this.#getRecord(testIndex)
    this.#skipSteps(record, step, event)
    // When a test has ended too late, the library makes the TimeoutError itself, so the record holds only one with the same
    // message. It takes over the error of the library here, because isShallowEqual compares the errors by identity
    if (isSameTimeout(record.event.error, event.error)) {
      record.event = { ...record.event, error: event.error }
      record.variantError = event.error
    }
    if (!isShallowEqual(record.event, event)) {
      throw new Error(
        `[test][CallbacksInvariant] ${step} begins with ${formatAny(event)}; expected: ${formatAny(record)}`,
      )
    }
    this.#beginStep(record, step)
  }

  /**
   * Call when a test begins. timeGivenUp is the moment after which the run no longer waits for its end, or null without such
   * a moment
   */
  beginTest(event: TestStartEvent<TestArgs>, timeGivenUp: number | null): void {
    this.begin('test', event)
    const record = this.#getRecord(event.testIndex)
    record.isTestRunning = true
    record.timeWaitEnd = timeGivenUp ?? Infinity
  }

  /** Call when the run begins to save the variant of a failed test */
  beginSave(testIndex: number): void {
    this.#beginStep(this.#getRecord(testIndex), 'save')
  }

  /** Call when a test itself ends, also if its timeout has failed it before */
  stopTest(testIndex: number): void {
    const record = this.#getRecord(testIndex)
    record.isTestRunning = false
    record.timeWaitEnd = Math.min(record.timeWaitEnd, this.#clock.time.value())
  }

  /** Call before the end of the step `test` if the test has passed */
  passTest(testIndex: number, result: TestIterations): void {
    const record = this.#getRecord(testIndex)
    record.event = { ...record.event, result }
  }

  /**
   * Call before the end of the step `test` if the test has failed. `save` says whether the run should save its variant. It is
   * null after an abort of the run. Then only onEnd gets the error
   */
  failTest(
    { error, args, testIndex }: TestErrorEvent<TestArgs>,
    save: SaveExpectation | null,
  ): void {
    const { isDebugged, runOptions } = this.#testCase
    const record = this.#getRecord(testIndex)
    record.event = { args, testIndex, error }
    record.hasFailed = true
    if (save != null) {
      record.steps.push('onError')
      if (isDebugged && !runOptions.dontPauseDebuggerOnError) {
        record.steps.push('repeat')
      }
      this.#addVariantError(record, error, save)
    }
  }

  /**
   * Call before the end of onStart, or of onEnd after a test that has passed, if this callback throws. No step but the save
   * comes after it. `save` is null after an abort of the run, because the error does not count then
   */
  failCallback(
    testIndex: number,
    error: unknown,
    save: SaveExpectation | null,
  ): void {
    const record = this.#getRecord(testIndex)
    // The first step is the callback itself
    record.steps.splice(1)
    record.hasFailed = true
    if (save != null) {
      this.#addVariantError(record, error, save)
    }
  }

  /**
   * Call when a step ends. If the run is done with a failed test now, returns the index of this test, and otherwise null. It
   * is done after the last step of this test, or if it repeats the test, after the last repeat
   */
  end(step: TestStep, testIndex: number): number | null {
    const record = this.#getRecord(testIndex)
    const { steps, failedRecord } = record
    if (!record.isStepRunning || steps[0] !== step) {
      throw new Error(
        `[test][CallbacksInvariant] ${step} ends; expected: ${formatAny(record)}`,
      )
    }
    record.isStepRunning = false
    record.timeStepEnd = this.#clock.time.value()
    steps.shift()
    if (steps.length > 0) {
      return null
    }
    if (failedRecord) {
      return this.#endRepeat(failedRecord, record.hasFailed)
    }
    this.#removeActive(record)
    return record.hasVariantError ? testIndex : null
  }

  /** Call when an abort from outside or an error ends the run, with the reason that the signals of the tests should get */
  onAbort(reason: unknown): void {
    this.#abortReasons.add(reason)
  }

  /** Call when onModeChange begins */
  beginModeChange(): void {
    this.#dropPastSaves()
    // Only a parallel run goes on to the next mode while tests of the last one still run
    if (
      this.#isModeChanging ||
      (this.#parallelLimit === 1 && this.activeCount > 0) ||
      this.#isFailedTestRunning()
    ) {
      throw new Error(
        `[test][CallbacksInvariant] onModeChange begins ${this.#describeActive()}`,
      )
    }
    this.#isModeChanging = true
    this.#parallelLimit = getParallelLimit(this.#testCase.runOptions.parallel)
  }

  /** Call when onModeChange ends */
  endModeChange(): void {
    this.#isModeChanging = false
  }

  /** Call after the end of the run */
  onRunEnd(): void {
    const time = this.#clock.time.value()
    this.#records.forEach(record => {
      const isTestForgotten = record.isTestRunning && time < record.timeWaitEnd
      if (this.#hasMissingStep(record) || isTestForgotten) {
        throw new Error(
          `[test][CallbacksInvariant] at ${time}, the run ends before the last steps of the test ${formatAny(record)}`,
        )
      }
    })
    if (this.#isModeChanging) {
      throw new Error(
        `[test][CallbacksInvariant] the run ends before onModeChange has ended`,
      )
    }
  }

  /**
   * Call when the last step of a repeat has ended. The run repeats a failed test until it passes, but not more than
   * REPEATS_MAX times. After the last repeat, the step `repeat` of the failed test ends, and its index is returned. Before it,
   * null is returned, and the next repeat has to begin at this moment
   */
  #endRepeat(failedRecord: TestRecord, hasFailed: boolean): number | null {
    failedRecord.repeat = null
    failedRecord.repeatsCount++
    if (!hasFailed || failedRecord.repeatsCount === REPEATS_MAX) {
      return this.end('repeat', failedRecord.event.testIndex)
    }
    failedRecord.isStepRunning = false
    failedRecord.timeStepEnd = this.#clock.time.value()
    return null
  }

  /** Whether the run has ended before a step of the test that it should have made. Call it after the end of the run */
  #hasMissingStep(record: TestRecord): boolean {
    const { isStepRunning, timeWaitEnd } = record
    const hasAborted = this.#abortReasons.size > 0
    const steps = getNeededSteps(record, hasAborted)
    if (steps.length !== 1 || !hasAborted) {
      return steps.length > 0
    }
    // An abort drops the last step of a test if this is the test itself, which was still waiting for its onStart, or whose
    // timeout has passed twice. In a parallel run, it also drops onError, because the error of a test that fails in the
    // moment of the abort can come after it
    const isTestDropped =
      steps[0] === 'test' &&
      (!isStepRunning || this.#clock.time.value() >= timeWaitEnd)
    const isOnErrorDropped =
      steps[0] === 'onError' && !isStepRunning && this.#parallelLimit > 1
    return !isTestDropped && !isOnErrorDropped
  }

  #getRecord(testIndex: number): TestRecord {
    const record = this.#records.get(testIndex)
    if (!record) {
      throw new Error(
        `[test][CallbacksInvariant] the test ${testIndex} has not begun`,
      )
    }
    return record
  }

  #addRecord({ args, testIndex }: TestEndEvent<TestArgs>): void {
    this.#dropPastSaves()
    const failedRecord = this.#findRepeated(args)
    if (failedRecord) {
      this.#beginStep(failedRecord, 'repeat')
    } else if (
      this.#isModeChanging ||
      this.activeCount >= this.#parallelLimit ||
      this.#isFailedTestRunning()
    ) {
      throw new Error(
        `[test][CallbacksInvariant] the test ${testIndex} begins ${this.#describeActive()}`,
      )
    }
    const { onStart, onEnd } = this.#testCase.callbackTypes
    const steps: TestStep[] = ['test']
    if (onStart !== 'none') {
      steps.unshift('onStart')
    }
    if (onEnd !== 'none') {
      steps.push('onEnd')
    }
    const record: TestRecord = {
      event: { args, testIndex },
      steps,
      isStepRunning: false,
      isSaveOptional: false,
      timeStepEnd: null,
      isTestRunning: false,
      timeWaitEnd: -Infinity,
      hasVariantError: false,
      variantError: null,
      hasFailed: false,
      failedRecord,
      repeat: null,
      repeatsCount: 0,
    }
    this.#records.set(testIndex, record)
    if (failedRecord) {
      // It runs in the slot of the failed test
      failedRecord.repeat = record
    } else {
      this.#activeRecords.add(record)
    }
  }

  /** Finds the failed test that the run repeats now with these args. It gives each repeat the object of the failed test */
  #findRepeated(args: TestArgs): TestRecord | null {
    for (const record of this.#activeRecords) {
      if (record.steps[0] === 'repeat' && record.event.args === args) {
        return record
      }
    }
    return null
  }

  #removeActive(record: TestRecord): void {
    this.#activeRecords.delete(record)
    this.#failureTimes.delete(record)
  }

  /** Removes the steps before the given one that the run may leave out. Call it when a callback begins, with its event */
  #skipSteps(
    record: TestRecord,
    step: TestStep,
    { error }: TestEndEvent<TestArgs>,
  ): void {
    const { steps, isStepRunning, timeWaitEnd } = record
    if (isSavePending(record)) {
      steps.shift()
    }
    if (step !== 'onEnd' || steps[0] !== 'test') {
      return
    }
    const time = this.#clock.time.value()
    // If the run is aborted while onStart lasts, the test does not start, and onEnd gets the reason of the abort
    const isNotStarted = !isStepRunning && this.#abortReasons.has(error)
    // After an abort of the run, nothing shows that the timeout of a test has interrupted it. If the test does not end, onEnd
    // comes when the timeout has passed twice
    const isGivenUp =
      isStepRunning && error instanceof TimeoutError && time === timeWaitEnd
    if (isNotStarted || isGivenUp) {
      steps.shift()
      record.isStepRunning = false
      record.event = { ...record.event, error: error as unknown }
      record.hasFailed = true
    }
    if (isGivenUp) {
      record.timeStepEnd = time
    }
  }

  /**
   * Checks that the step is the next one of the test, and that it begins at the moment when the one before has ended. Only
   * the callbacks after an interrupted test wait longer, until this test itself has ended
   */
  #beginStep(record: TestRecord, step: TestStep): void {
    const { steps, isStepRunning, timeStepEnd, timeWaitEnd } = record
    const time = this.#clock.time.value()
    let timeExpected = timeStepEnd ?? time
    if (step !== 'save') {
      timeExpected = Math.max(timeExpected, timeWaitEnd)
    }
    if (isStepRunning || steps[0] !== step || time !== timeExpected) {
      throw new Error(
        `[test][CallbacksInvariant] ${step} begins at ${time}; expected at ${timeExpected}: ${formatAny(record)}`,
      )
    }
    record.isStepRunning = true
  }

  /** Call before the end of the step whose error fails the variant. If the run should save the variant, it does so next */
  #addVariantError(
    record: TestRecord,
    error: unknown,
    save: SaveExpectation,
  ): void {
    record.hasVariantError = true
    record.variantError = error
    if (save !== 'no') {
      record.steps.splice(1, 0, 'save')
      record.isSaveOptional = save === 'maybe'
    }
    this.#failureTimes.set(record, this.#clock.time.value())
  }

  /**
   * Removes each save that the run has left out. A save begins in the moment of the error, so after this moment it can no
   * longer come
   */
  #dropPastSaves(): void {
    const time = this.#clock.time.value()
    this.#failureTimes.forEach((timeFailed, record) => {
      if (timeFailed < time && isSavePending(record)) {
        record.steps.shift()
        if (record.steps.length === 0) {
          this.#removeActive(record)
        }
      }
    })
  }

  /**
   * Whether a test has failed before this moment and still has steps left. The run should then begin no other test, because
   * its error ends the run or excludes variants. In the moment of the failure, the run may not know of it yet
   */
  #isFailedTestRunning(): boolean {
    const time = this.#clock.time.value()
    return [...this.#failureTimes.values()].some(o => o < time)
  }

  #describeActive(): string {
    return this.#isModeChanging
      ? 'before onModeChange has ended'
      : `while ${this.activeCount} tests have steps left, and ${this.#failureTimes.size} of them have failed; expected at most ${this.#parallelLimit} tests at the same time, and none after a failure`
  }
}

/** Whether the next step of the test is a save that the run may leave out, and that has not begun */
function isSavePending({
  steps,
  isStepRunning,
  isSaveOptional,
}: TestRecord): boolean {
  return steps[0] === 'save' && isSaveOptional && !isStepRunning
}

/**
 * The steps that are left, without those that the run may leave out: such a save, and after an abort the next repeats. A
 * repeat that has begun has a record of its own
 */
function getNeededSteps(record: TestRecord, hasAborted: boolean): TestStep[] {
  const steps = isSavePending(record) ? record.steps.slice(1) : record.steps
  return hasAborted ? steps.filter(o => o !== 'repeat') : steps
}
