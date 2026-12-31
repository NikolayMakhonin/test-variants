import {
  type ClockMock,
  deepEqualJsonLike,
  formatAny,
} from '@flemist/simple-utils'
import { TestVariantsError } from '../../TestVariantsError'
import type { TestErrorEvent, TestVariantsResult } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from '../helpers/getParallelLimit'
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

type ErrorsToThrow = {
  /** The failed tests. The run throws a TestVariantsError of one of them */
  events: TestErrorEvent<TestArgs>[]
  /** The errors that the run throws as they are: that of onModeChange, and the reason of an abort */
  others: unknown[]
}

/** Checks that a run with errors throws a TestVariantsError of the best of them, or returns it with dontThrowIfError */
export class ErrorInvariant {
  /** What the error of the run should name, because no template gives these args. Mostly, the list is empty */
  readonly #argsWithoutTemplate: TestCase['argsWithoutTemplate']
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

  constructor(testCase: TestCase, runModel: RunModel, clock: ClockMock) {
    const { runOptions, argsWithoutTemplate } = testCase
    this.#argsWithoutTemplate = argsWithoutTemplate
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
    if (this.#argsWithoutTemplate.length > 0) {
      this.#checkErrorAboutArgs(caughtError)
      return
    }
    const bestErrors = this.#getBestErrors()
    const bestError = result?.bestError
    const { events, others } = this.#getErrorsToThrow(bestErrors, abortReason)
    const isExpected =
      events.length > 0 || others.length > 0
        ? isErrorOfEvents(events, caughtError) || others.includes(caughtError)
        : caughtError == null &&
          (bestError
            ? isErrorOfEvents(bestErrors, bestError)
            : bestErrors.length === 0)
    if (!isExpected) {
      throw new Error(
        `[test][ErrorInvariant] the run throws ${formatAny(caughtError)} and returns ${formatAny(bestError)}; expected to throw a TestVariantsError of one of ${formatAny(events)}, or one of ${formatAny(others)}, or to return a TestVariantsError of one of ${formatAny(bestErrors)}`,
      )
    }
  }

  /** Checks the error of a run that has saved variants with args without a template. Below its first line, it names them */
  #checkErrorAboutArgs(caughtError: unknown): void {
    const message = caughtError instanceof Error ? caughtError.message : ''
    const lines = message.split('\n').slice(1)
    if (!deepEqualJsonLike(lines, this.#argsWithoutTemplate)) {
      throw new Error(
        `[test][ErrorInvariant] the run throws ${formatAny(caughtError)}; expected: an error that names the args without a template: ${formatAny(this.#argsWithoutTemplate)}`,
      )
    }
  }

  /** What the run should throw. When both lists are empty, the run should throw nothing */
  #getErrorsToThrow(
    bestErrors: TestErrorEvent<TestArgs>[],
    abortReason: unknown,
  ): ErrorsToThrow {
    const { findBestError } = this.#runOptions
    const modeChangeError = this.#modeChangeError
    if (modeChangeError) {
      if (findBestError || bestErrors.length === 0) {
        return { events: [], others: [modeChangeError.error] }
      }
      // A test of a parallel run has failed too, and its error ends the run if it comes first. The callbacks of this test can
      // last until after the error of onModeChange. In the same moment, the order is unknown
      const timeFirst = Math.min(...this.#failureTimes.values())
      return {
        events: bestErrors,
        others: timeFirst < modeChangeError.time ? [] : [modeChangeError.error],
      }
    }
    // The variant has failed before the abort, which has come only during a callback of its test
    if (bestErrors.length > 0 && this.#runModel.doesErrorEndRun) {
      return { events: bestErrors, others: [] }
    }
    if (abortReason != null) {
      return { events: [], others: [abortReason] }
    }
    return {
      events: findBestError?.dontThrowIfError ? [] : bestErrors,
      others: [],
    }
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

/**
 * Whether the value is a TestVariantsError of one of the failed tests: with the error of this test as its cause, and with
 * its args and its index
 */
function isErrorOfEvents(
  events: readonly TestErrorEvent<TestArgs>[],
  value: unknown,
): boolean {
  return (
    value instanceof TestVariantsError &&
    events.some(
      o =>
        o.error === value.cause &&
        o.args === value.args &&
        o.tests === value.tests,
    )
  )
}
