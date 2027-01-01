import {
  type ClockMock,
  deepEqualJsonLike,
  formatAny,
} from '@flemist/simple-utils'
import { TestVariantsError } from '../../TestVariantsError'
import type { TestErrorEvent, TestVariantsResult } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { ErrorOfLibrary } from '../helpers/ErrorOfLibrary'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isSameTimeout } from '../helpers/isSameTimeout'
import type { RunModel } from '../RunModel'
import type { RunOptions, TestArgs } from '../types'

type VariantError = {
  /** The error of a failed test, or that of a callback around a test that has not failed itself */
  event: TestErrorEvent<TestArgs>
  /** The index of the variant */
  variantIndex: number
  /** When the test or the callback has failed */
  timeFailed: number
  /** The errors of the save and of the callbacks that came after this error, in their order */
  laterErrors: unknown[]
  /**
   * Whether the run reports the error. It does not if an abort of the run has come right after the test has thrown, in the
   * same moment
   */
  isReported: boolean
}

type ModeChangeError = {
  error: Error
  time: number
  doesEndRun: boolean
}

type ErrorsToThrow = {
  /** The run throws a TestVariantsError of one of these errors */
  variantErrors: VariantError[]
  /** The errors that the run throws as they are: that of onModeChange, and the reason of an abort */
  others: unknown[]
}

/**
 * Checks that a run with errors throws a TestVariantsError of the best of them, or returns it with dontThrowIfError, with the
 * errors that came after it. Also checks that a run rejects if its modes have made no test
 */
export class ErrorInvariant {
  /** What the error of the run should name, because no template gives these args. Mostly, the list is empty */
  readonly #argsWithoutTemplate: TestCase['argsWithoutTemplate']
  readonly #runOptions: RunOptions
  readonly #runModel: RunModel
  readonly #clock: ClockMock
  readonly #isParallel: boolean
  /** The errors of all variants, by the index of the test, in the order in which they came */
  readonly #variantErrors = new Map<number, VariantError>()
  /** The error that onModeChange has thrown, or null. In a test case, at most one call of it throws */
  #modeChangeError: ModeChangeError | null = null

  constructor(testCase: TestCase, runModel: RunModel, clock: ClockMock) {
    const { runOptions, argsWithoutTemplate } = testCase
    this.#argsWithoutTemplate = argsWithoutTemplate
    this.#runOptions = runOptions
    this.#runModel = runModel
    this.#clock = clock
    this.#isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call when a variant fails, with the error of its test, or of a callback around a test that has not failed itself */
  onVariantError(event: TestErrorEvent<TestArgs>, variantIndex: number): void {
    this.#variantErrors.set(event.testIndex, {
      event,
      variantIndex,
      timeFailed: this.#clock.time.value(),
      laterErrors: [],
      isReported: false,
    })
  }

  /** Call when it is sure that the run reports the error of the test: when onError begins, or when a callback has failed it */
  onReported(testIndex: number): void {
    this.#variantErrors.get(testIndex)!.isReported = true
  }

  /**
   * Call when the save, a callback, or the test itself after its timeout throws after the error of the test. After an abort of
   * the run, no error counts
   */
  onLaterError(testIndex: number, error: Error): void {
    this.#variantErrors.get(testIndex)?.laterErrors.push(error)
  }

  /** Call before onModeChange throws an error, with whether this ends the run. After an abort of the run, it does not */
  onModeChangeError(error: Error, doesEndRun: boolean): void {
    this.#modeChangeError = {
      error,
      time: this.#clock.time.value(),
      doesEndRun,
    }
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
    const { noTestsErrors } = this.#runModel
    if (noTestsErrors.length > 0) {
      checkNoTestsError(noTestsErrors, caughtError)
      return
    }
    const bestErrors = this.#getBestErrors(() => true)
    const bestError = result?.bestError
    const { variantErrors, others } = this.#getErrorsToThrow(
      bestErrors,
      abortReason,
    )
    const isExpected =
      variantErrors.length > 0 || others.length > 0
        ? this.#isErrorOfVariants(variantErrors, caughtError) ||
          others.includes(caughtError)
        : caughtError == null &&
          (bestError
            ? this.#isErrorOfVariants(bestErrors, bestError)
            : bestErrors.length === 0)
    if (!isExpected) {
      throw new Error(
        `[test][ErrorInvariant] the run throws ${formatAny(caughtError)} and returns ${formatAny(bestError)}; expected to throw a TestVariantsError of one of ${formatAny(variantErrors)}, or one of ${formatAny(others)}, or to return a TestVariantsError of one of ${formatAny(bestErrors)}`,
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
    bestErrors: VariantError[],
    abortReason: unknown,
  ): ErrorsToThrow {
    const { findBestError } = this.#runOptions
    const modeChangeError = this.#modeChangeError
    if (modeChangeError?.doesEndRun) {
      // If tests have failed before, one of their errors stays that of the run, also if the callbacks of its test last longer
      // than onModeChange. For the errors of the same moment, the order is unknown
      const { error, time } = modeChangeError
      const errorsBefore = this.#getBestErrors(o => o.timeFailed < time)
      const errorsOfMoment = this.#getReportedErrors().filter(
        o => o.timeFailed >= time,
      )
      return {
        variantErrors: [...errorsBefore, ...errorsOfMoment],
        others: errorsBefore.length > 0 ? [] : [error],
      }
    }
    // If an error ends the run, the variant has failed before the abort, which has come only while the run handled this error
    const isEndedByError =
      bestErrors.length > 0 && this.#runModel.doesErrorEndRun
    if (abortReason != null && !isEndedByError) {
      return { variantErrors: [], others: [abortReason] }
    }
    return {
      variantErrors: findBestError?.dontThrowIfError ? [] : bestErrors,
      others: [],
    }
  }

  #getReportedErrors(): VariantError[] {
    return [...this.#variantErrors.values()].filter(o => o.isReported)
  }

  /**
   * The errors that the run can end with, of all reported ones that pass the filter. A parallel run handles the errors of one
   * moment in an unknown order
   */
  #getBestErrors(filter: (o: VariantError) => boolean): VariantError[] {
    let variantErrors = this.#getReportedErrors().filter(filter)
    if (this.#runOptions.findBestError) {
      const indexMin = Math.min(...variantErrors.map(o => o.variantIndex))
      variantErrors = variantErrors.filter(o => o.variantIndex === indexMin)
    }
    // The test that fails first ends the run. With findBestError, a later error of the best variant is not a better one
    if (!this.#isParallel) {
      return variantErrors.slice(0, 1)
    }
    const timeFirst = Math.min(...variantErrors.map(o => o.timeFailed))
    return variantErrors.filter(o => o.timeFailed === timeFirst)
  }

  /**
   * Whether the value is a TestVariantsError of one of these errors: with the error of the test as its cause, with its args
   * and its index, and with the errors that came after it. An error of onModeChange is one of these. It can stand at any
   * place, because the callbacks of the test can last longer than onModeChange
   */
  #isErrorOfVariants(
    variantErrors: readonly VariantError[],
    value: unknown,
  ): boolean {
    if (!(value instanceof TestVariantsError)) {
      return false
    }
    const errorOfModeChange = this.#modeChangeError?.error
    const laterErrors = value.laterErrors.filter(o => o !== errorOfModeChange)
    const countOfModeChange = value.laterErrors.length - laterErrors.length
    return (
      countOfModeChange === (errorOfModeChange ? 1 : 0) &&
      variantErrors.some(
        o =>
          // For a test that ends after its timeout, the library makes another TimeoutError than the checks
          (o.event.error === value.cause ||
            isSameTimeout(o.event.error, value.cause)) &&
          o.event.args === value.args &&
          o.event.testIndex === value.testIndex &&
          isSameErrors(o.laterErrors, laterErrors),
      )
    )
  }
}

/** Whether both lists hold the same errors in the same order. An error of the library is the same by its message */
function isSameErrors(
  expected: readonly unknown[],
  actual: readonly unknown[],
): boolean {
  return (
    expected.length === actual.length &&
    expected.every((error, i) =>
      error instanceof ErrorOfLibrary
        ? error.isSame(actual[i])
        : error === actual[i],
    )
  )
}

/** Checks that a run whose modes have made no test rejects, and that the message begins with one of these texts */
function checkNoTestsError(
  noTestsErrors: readonly string[],
  caughtError: unknown,
): void {
  const message = caughtError instanceof Error ? caughtError.message : ''
  if (!noTestsErrors.some(o => message.startsWith(o))) {
    throw new Error(
      `[test][ErrorInvariant] the run throws ${formatAny(caughtError)}; expected: an error that begins with one of ${formatAny(noTestsErrors)}`,
    )
  }
}
