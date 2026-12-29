import { type ClockMock, formatAny } from '@flemist/simple-utils'
import type { TestErrorEvent, TestVariantsResult } from '../../types'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isShallowEqual } from '../helpers/isShallowEqual'
import type { RunModel } from '../RunModel'
import type { RunOptions, TestArgs } from '../types'

type VariantError = {
  /** The error of a failed test, or in place of it the error that a callback of the test throws */
  event: TestErrorEvent<TestArgs>
  /** The index of the variant */
  variantIndex: number
  /** When the test has failed, or if it has passed, when its callback has thrown */
  timeFailed: number
  /** When the last callback of the test has ended */
  timeEnd: number
}

type ModeChangeError = {
  error: Error
  time: number
}

/** Checks that a run with errors throws the best of them, or returns it with dontThrowIfError */
export class ErrorInvariant {
  readonly #runOptions: RunOptions
  readonly #runModel: RunModel
  readonly #clock: ClockMock
  readonly #isParallel: boolean
  /** The errors of all failed tests, in the order in which the run gets them */
  readonly #variantErrors: VariantError[] = []
  /** When each failed test has failed, by the index of the test */
  readonly #failureTimes = new Map<number, number>()
  /** The error of onModeChange that has ended the run, or null */
  #modeChangeError: ModeChangeError | null = null

  constructor(runOptions: RunOptions, runModel: RunModel, clock: ClockMock) {
    this.#runOptions = runOptions
    this.#runModel = runModel
    this.#clock = clock
    this.#isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call when a test or a callback around it fails, before it throws. `tests` is the index of the test */
  onVariantError(tests: number): void {
    // An error of a callback that comes after that of the test does not change when the test has failed
    if (!this.#failureTimes.has(tests)) {
      this.#failureTimes.set(tests, this.#clock.time.value())
    }
  }

  /** Call after the last callback of a failed test, with the error that the run should take for its variant */
  onError(event: TestErrorEvent<TestArgs>, variantIndex: number): void {
    this.#variantErrors.push({
      event,
      variantIndex,
      timeFailed: this.#failureTimes.get(event.tests)!,
      timeEnd: this.#clock.time.value(),
    })
  }

  /** Call before onModeChange throws an error that ends the run */
  onModeChangeError(error: Error): void {
    this.#modeChangeError = { error, time: this.#clock.time.value() }
  }

  /** Call after the end of the run. abortReason is the reason of an abort from outside, if there was one */
  onRunEnd(
    result: null | TestVariantsResult<TestArgs>,
    caughtError: unknown,
    abortReason: unknown,
  ): void {
    const bestErrors = this.#getBestErrors()
    const bestError = result?.bestError
    const errorsToThrow = this.#getErrorsToThrow(bestErrors, abortReason)
    const isExpected =
      errorsToThrow.length > 0
        ? errorsToThrow.includes(caughtError)
        : caughtError == null &&
          (bestError
            ? bestErrors.some(o => isShallowEqual(o, bestError))
            : bestErrors.length === 0)
    if (!isExpected) {
      throw new Error(
        `[test][ErrorInvariant] the run throws ${formatAny(caughtError)} and returns ${formatAny(bestError)}; expected to throw one of ${formatAny(errorsToThrow)}, or to return one of ${formatAny(bestErrors)}`,
      )
    }
  }

  /** The errors one of which the run should throw. When there are none, the run should throw nothing */
  #getErrorsToThrow(
    bestErrors: TestErrorEvent<TestArgs>[],
    abortReason: unknown,
  ): unknown[] {
    const { findBestError } = this.#runOptions
    const errors = bestErrors.map((o): unknown => o.error)
    const modeChangeError = this.#modeChangeError
    if (modeChangeError) {
      if (findBestError || errors.length === 0) {
        return [modeChangeError.error]
      }
      // A test of a parallel run has failed too, and its error ends the run if it comes first. The callbacks of this test can
      // last until after the error of onModeChange. In the same moment, the order is unknown
      const timeFirst = Math.min(...this.#failureTimes.values())
      return timeFirst < modeChangeError.time
        ? errors
        : [modeChangeError.error, ...errors]
    }
    // The variant has failed before the abort, which has come only during a callback of its test
    if (errors.length > 0 && this.#runModel.doesErrorEndRun) {
      return errors
    }
    if (abortReason != null) {
      return [abortReason]
    }
    return findBestError?.dontThrowIfError ? [] : errors
  }

  /** The errors that the run can end with. A parallel run handles the errors of one moment in an unknown order */
  #getBestErrors(): TestErrorEvent<TestArgs>[] {
    const { findBestError } = this.#runOptions
    const variantErrors = this.#variantErrors
    const best = findBestError
      ? variantErrors.filter(o => this.#runModel.isBestError(o.variantIndex))
      : []
    let errors: VariantError[]
    if (best.length > 0) {
      // Without parallel, each of them is better than the one before it, or it comes from the same variant
      errors = this.#isParallel ? best : best.slice(-1)
    } else if (this.#isParallel) {
      // The test that fails first ends a run without findBestError. With it, the error that the run handles first stays the
      // best one while none limits the run
      const timeKey = findBestError ? 'timeEnd' : 'timeFailed'
      const timeFirst = Math.min(...variantErrors.map(o => o[timeKey]))
      errors = variantErrors.filter(o => o[timeKey] === timeFirst)
    } else {
      errors = variantErrors.slice(0, 1)
    }
    return errors.map(o => o.event)
  }
}
