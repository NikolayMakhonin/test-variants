import { type ClockMock, formatAny, TimeoutError } from '@flemist/simple-utils'
import type { TestEndEvent } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isShallowEqual } from '../helpers/isShallowEqual'
import type { TestArgs, TestStep } from '../types'

type TestRecord = {
  /** What the next callback of the test should get. After the end of the test, it holds its result or its error too */
  event: TestEndEvent<TestArgs>
  /** The steps that have not ended yet, in their order */
  steps: TestStep[]
  /** Whether the first of these steps has begun */
  isStepRunning: boolean
}

/**
 * Checks the callbacks of a run: that the steps of each test come in their order, that each callback gets the right event,
 * and that the run waits for the promises of the callbacks
 */
export class CallbacksInvariant {
  readonly #testCase: TestCase
  /** How many tests can run at the same time. Before the first mode, a run tests its saved variants one at a time */
  #parallelLimit = 1
  /** All tests that have begun, by their indexes */
  readonly #records = new Map<number, TestRecord>()
  /** The count of the tests that have steps left */
  #activeCount = 0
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

  /** The count of the tests that have begun and have steps left */
  get activeCount(): number {
    return this.#activeCount
  }

  /**
   * The indexes of the tests of which a step runs now, in the order of their starts. Between two steps of a test only
   * microtasks run, so a timer finds each test here that has steps left. Only a test whose last step an abort has dropped is
   * missing
   */
  get runningTests(): number[] {
    const result: number[] = []
    this.#records.forEach((record, tests) => {
      if (record.isStepRunning) {
        result.push(tests)
      }
    })
    return result
  }

  /** Call when a step of a test begins, with the event that the callback gets */
  begin(step: TestStep, event: TestEndEvent<TestArgs>): void {
    const { tests } = event
    if (tests === this.#records.size) {
      this.#addRecord(event)
    }
    const record = this.#records.get(tests)
    if (record && step === 'onEnd') {
      this.#skipTestAfterAbort(record, event)
    }
    // When a test has ended too late, the library makes the TimeoutError itself, so the record holds only one with the same
    // message. It takes over the error of the library here, because isShallowEqual compares the errors by identity
    if (record && isSameTimeout(record.event.error, event.error)) {
      record.event = { ...record.event, error: event.error }
    }
    if (
      record == null ||
      record.isStepRunning ||
      record.steps[0] !== step ||
      !isShallowEqual(record.event, event)
    ) {
      throw new Error(
        `[test][CallbacksInvariant] ${step} begins with ${formatAny(event)}; expected: ${formatAny(record)}`,
      )
    }
    record.isStepRunning = true
  }

  /**
   * Call when the step ends. After the test itself, the event is what onEnd should get, and isRunAborted says whether the
   * run was aborted before. Then onError should not get the error of the test
   */
  end(
    step: TestStep,
    event: TestEndEvent<TestArgs>,
    isRunAborted?: boolean,
  ): void {
    const record = this.#records.get(event.tests)
    if (!record?.isStepRunning || record.steps[0] !== step) {
      throw new Error(
        `[test][CallbacksInvariant] ${step} ends with ${formatAny(event)}; expected: ${formatAny(record)}`,
      )
    }
    record.isStepRunning = false
    record.steps.shift()
    if (step === 'test') {
      record.event = event
      if ('error' in event && !isRunAborted) {
        record.steps.push('onError')
        this.#failureTimes.set(record, this.#clock.time.value())
      }
    }
    if (record.steps.length === 0) {
      this.#activeCount--
      this.#failureTimes.delete(record)
    }
  }

  /**
   * Call before the end of a callback of a test that throws. The test should get no other callback then. But if the run has
   * aborted before, the error of onEnd is only logged, and onError still gets that of the test. hasRunAborted is null if
   * this is unknown
   */
  onCallbackError(
    name: Exclude<TestStep, 'test'>,
    tests: number,
    hasRunAborted: boolean | null,
  ): void {
    if (name !== 'onEnd' || hasRunAborted === false) {
      // The first step is the callback itself
      this.#records.get(tests)?.steps.splice(1)
    }
  }

  /** Call when an abort from outside or an error ends the run, with the reason that the signals of the tests should get */
  onAbort(reason: unknown): void {
    this.#abortReasons.add(reason)
  }

  /** Call when onModeChange begins */
  beginModeChange(): void {
    // Only a parallel run goes on to the next mode while tests of the last one still run
    if (
      this.#isModeChanging ||
      (this.#parallelLimit === 1 && this.#activeCount > 0) ||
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
    const hasAborted = this.#abortReasons.size > 0
    this.#records.forEach(record => {
      const { steps, isStepRunning } = record
      // An abort drops the last step of a test if this is the test itself, which was still waiting for its onStart, or in a
      // parallel run onError, because the error of a test that fails in the moment of the abort can come after it
      const canBeDropped =
        steps[0] === 'test' ||
        (steps[0] === 'onError' && this.#parallelLimit > 1)
      const isDropped =
        hasAborted && canBeDropped && steps.length === 1 && !isStepRunning
      if (steps.length > 0 && !isDropped) {
        throw new Error(
          `[test][CallbacksInvariant] the run ends before the last steps of the test ${formatAny(record)}`,
        )
      }
    })
    if (this.#isModeChanging) {
      throw new Error(
        `[test][CallbacksInvariant] the run ends before onModeChange has ended`,
      )
    }
  }

  #addRecord({ args, tests }: TestEndEvent<TestArgs>): void {
    if (
      this.#isModeChanging ||
      this.#activeCount >= this.#parallelLimit ||
      this.#isFailedTestRunning()
    ) {
      throw new Error(
        `[test][CallbacksInvariant] the test ${tests} begins ${this.#describeActive()}`,
      )
    }
    this.#activeCount++
    const { onStart, onEnd } = this.#testCase.callbackTypes
    const steps: TestStep[] = ['test']
    if (onStart !== 'none') {
      steps.unshift('onStart')
    }
    if (onEnd !== 'none') {
      steps.push('onEnd')
    }
    this.#records.set(tests, {
      event: { args, tests },
      steps,
      isStepRunning: false,
    })
  }

  /**
   * If the run is aborted while onStart lasts, the test does not start, and onEnd gets the reason of the abort. Call this
   * when onEnd begins. If its error is such a reason, a test that has not started is no step of the record any more
   */
  #skipTestAfterAbort(
    record: TestRecord,
    { error }: TestEndEvent<TestArgs>,
  ): void {
    if (record.steps[0] === 'test' && this.#abortReasons.has(error)) {
      record.steps.shift()
      record.event = { ...record.event, error: error as unknown }
    }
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
      : `while ${this.#activeCount} tests have steps left, and ${this.#failureTimes.size} of them have failed; expected at most ${this.#parallelLimit} tests at the same time, and none after a failure`
  }
}

/** Whether both errors tell of the same timeout */
function isSameTimeout(a: unknown, b: unknown): boolean {
  return (
    a instanceof TimeoutError &&
    b instanceof TimeoutError &&
    a.message === b.message
  )
}
