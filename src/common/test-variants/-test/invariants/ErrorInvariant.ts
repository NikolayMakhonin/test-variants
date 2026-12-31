import {
  type ClockMock,
  deepEqualJsonLike,
  formatAny,
} from '@flemist/simple-utils'
import { TestVariantsError } from '../../TestVariantsError'
import type { TestErrorEvent, TestVariantsResult } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from '../helpers/getParallelLimit'
import { isSameTimeout } from '../helpers/isSameTimeout'
import { isShallowEqual } from '../helpers/isShallowEqual'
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

  /** Call when a variant fails, with the error of its test, or of a callback around a test that has not failed itself */
  onVariantError(event: TestErrorEvent<TestArgs>, variantIndex: number): void {
    this.#variantErrors.set(event.tests, {
      event,
      variantIndex,
      timeFailed: this.#clock.time.value(),
      laterErrors: [],
      isReported: false,
    })
  }

  /** Call when it is sure that the run reports the error of the test: when onError begins, or when a callback has failed it */
  onReported(tests: number): void {
    this.#variantErrors.get(tests)!.isReported = true
  }

  /** Call when the save or a callback throws after the error of the test. After an abort of the run, no error counts */
  onLaterError(tests: number, error: Error): void {
    this.#variantErrors.get(tests)?.laterErrors.push(error)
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
    const { noTestsErrors } = this.#runModel
    if (noTestsErrors.length > 0) {
      checkNoTestsError(noTestsErrors, caughtError)
      return
    }
    const bestErrors = this.#getBestErrors()
    const bestError = result?.bestError
    const { variantErrors, others } = this.#getErrorsToThrow(
      bestErrors,
      abortReason,
    )
    const isExpected =
      variantErrors.length > 0 || others.length > 0
        ? isErrorOfVariants(variantErrors, caughtError) ||
          others.includes(caughtError)
        : caughtError == null &&
          (bestError
            ? isErrorOfVariants(bestErrors, bestError)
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
    if (modeChangeError) {
      if (findBestError || bestErrors.length === 0) {
        return { variantErrors: [], others: [modeChangeError.error] }
      }
      // A test of a parallel run has failed too, and its error ends the run if it comes first. The callbacks of this test can
      // last until after the error of onModeChange. In the same moment, the order is unknown
      const [{ timeFailed }] = bestErrors
      return {
        variantErrors: bestErrors,
        others:
          timeFailed < modeChangeError.time ? [] : [modeChangeError.error],
      }
    }
    // The variant has failed before the abort, which has come only while the run handled its error
    if (bestErrors.length > 0 && this.#runModel.doesErrorEndRun) {
      return { variantErrors: bestErrors, others: [] }
    }
    if (abortReason != null) {
      return { variantErrors: [], others: [abortReason] }
    }
    return {
      variantErrors: findBestError?.dontThrowIfError ? [] : bestErrors,
      others: [],
    }
  }

  /** The errors that the run can end with. A parallel run handles the errors of one moment in an unknown order */
  #getBestErrors(): VariantError[] {
    const variantErrors = [...this.#variantErrors.values()].filter(
      o => o.isReported,
    )
    if (this.#runOptions.findBestError) {
      const best = variantErrors.filter(o =>
        this.#runModel.isBestError(o.variantIndex),
      )
      // Without parallel, a variant can fail again only if the run may test the best failed one again. The last error counts
      return this.#isParallel ? best : best.slice(-1)
    }
    if (!this.#isParallel) {
      return variantErrors.slice(0, 1)
    }
    // The test that fails first ends the run
    const timeFirst = Math.min(...variantErrors.map(o => o.timeFailed))
    return variantErrors.filter(o => o.timeFailed === timeFirst)
  }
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

/**
 * Whether the value is a TestVariantsError of one of these errors: with the error of the test as its cause, with its args and
 * its index, and with the errors that came after it
 */
function isErrorOfVariants(
  variantErrors: readonly VariantError[],
  value: unknown,
): boolean {
  return (
    value instanceof TestVariantsError &&
    variantErrors.some(
      ({ event, laterErrors }) =>
        // For a test that ends after its timeout, the library makes another TimeoutError than the checks
        (event.error === value.cause ||
          isSameTimeout(event.error, value.cause)) &&
        event.args === value.args &&
        event.tests === value.tests &&
        isShallowEqual(laterErrors, value.laterErrors),
    )
  )
}
