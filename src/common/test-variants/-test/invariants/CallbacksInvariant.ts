import { formatAny } from '@flemist/simple-utils'
import { type TestEndEvent, TimeoutError } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isShallowEqual } from '../helpers/isShallowEqual'
import type { TestArgs } from '../types'

/** What happens to a test, in this order. A run can lack onStart and onEnd, and onError comes only after an error */
type TestStep = 'onStart' | 'test' | 'onEnd' | 'onError'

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
  private readonly _testCase: TestCase
  private readonly _parallelLimit: number
  /** All tests that have begun, by their indexes */
  private readonly _records = new Map<number, TestRecord>()
  /** The count of the tests that have steps left */
  private _activeCount = 0
  private _isModeChanging = false
  private _isErrorReported = false

  constructor(testCase: TestCase) {
    this._testCase = testCase
    this._parallelLimit = getParallelLimit(testCase.runOptions.parallel)
  }

  /** Call when a step of a test begins, with the event that the callback gets */
  begin(step: TestStep, event: TestEndEvent<TestArgs>): void {
    const { tests } = event
    if (tests === this._records.size) {
      this._addRecord(event)
    }
    const record = this._records.get(tests)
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
    const record = this._records.get(event.tests)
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
      }
    }
    if (step === 'onError') {
      this._isErrorReported = true
    }
    if (record.steps.length === 0) {
      this._activeCount--
    }
  }

  /** Call when onModeChange begins */
  beginModeChange(): void {
    // Only a parallel run goes on to the next mode while tests of the last one still run
    if (
      this._isModeChanging ||
      (this._parallelLimit === 1 && this._activeCount > 0)
    ) {
      throw new Error(
        `[test][CallbacksInvariant] onModeChange begins ${this._describeActive()}`,
      )
    }
    this._isModeChanging = true
  }

  /** Call when onModeChange ends */
  endModeChange(): void {
    this._isModeChanging = false
  }

  /** Call after the end of the run. isAborted says whether the run was aborted from outside */
  validateFinal(isAborted: boolean): void {
    // An abort from outside ends a parallel run, and without findBestError its first error does too. The run then drops
    // the errors of its other tests, also of those that have failed at the same moment
    const canDropErrors =
      this._parallelLimit > 1 &&
      (isAborted ||
        (this._isErrorReported && !this._testCase.runOptions.findBestError))
    this._records.forEach(record => {
      const isDropped =
        canDropErrors && record.steps[0] === 'onError' && !record.isStepRunning
      if (record.steps.length > 0 && !isDropped) {
        throw new Error(
          `[test][CallbacksInvariant] the run ends before the last steps of the test ${formatAny(record)}`,
        )
      }
    })
    if (this._isModeChanging) {
      throw new Error(
        `[test][CallbacksInvariant] the run ends before onModeChange has ended`,
      )
    }
  }

  private _addRecord({ args, tests }: TestEndEvent<TestArgs>): void {
    if (this._isModeChanging || this._activeCount >= this._parallelLimit) {
      throw new Error(
        `[test][CallbacksInvariant] the test ${tests} begins ${this._describeActive()}`,
      )
    }
    this._activeCount++
    const { onStart, onEnd } = this._testCase.callbackTypes
    const steps: TestStep[] = ['test']
    if (onStart !== 'none') {
      steps.unshift('onStart')
    }
    if (onEnd !== 'none') {
      steps.push('onEnd')
    }
    this._records.set(tests, {
      event: { args, tests },
      steps,
      isStepRunning: false,
    })
  }

  private _describeActive(): string {
    return this._isModeChanging
      ? 'before onModeChange has ended'
      : `while ${this._activeCount} tests have steps left; expected at most ${this._parallelLimit} tests at the same time`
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
