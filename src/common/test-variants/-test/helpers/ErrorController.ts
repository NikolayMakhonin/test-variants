import type { TestCase } from '../generators/generateTestCase'
import type { TestStep } from '../types'
import { TestError } from './TestError'

/** Makes the errors of a run: decides which tests fail, and which call of onModeChange */
export class ErrorController {
  private readonly _testCase: TestCase
  /** How many tests each of the failing variants has had */
  private readonly _variantTests = new Map<number, number>()
  /** The indexes of the tests that fail */
  private readonly _failingTests = new Set<number>()
  /** How often the run has called onModeChange */
  private _modeChanges = 0

  constructor(testCase: TestCase) {
    this._testCase = testCase
  }

  /** Call when the run has picked a variant for a test. `tests` is the index of this test */
  onPick(tests: number, variantIndex: number): void {
    const { errorVariantIndexes, retriesToError } = this._testCase
    if (!errorVariantIndexes.includes(variantIndex)) {
      return
    }
    const variantTests = (this._variantTests.get(variantIndex) ?? 0) + 1
    this._variantTests.set(variantIndex, variantTests)
    // A failing variant passes retriesToError times before each of its errors
    if (variantTests % (retriesToError + 1) === 0) {
      this._failingTests.add(tests)
    }
  }

  /** Gives the error that the step of the test should throw, or null */
  createError(step: TestStep, tests: number): Error | null {
    if (
      !this._failingTests.has(tests) ||
      !this._testCase.errorSteps.includes(step)
    ) {
      return null
    }
    return new TestError(
      step === 'test'
        ? `the test ${tests} fails`
        : `${step} of the test ${tests} fails`,
    )
  }

  /** Call once in each onModeChange. Gives the error that it should throw, or null */
  createModeChangeError(): Error | null {
    const index = this._modeChanges
    this._modeChanges++
    return index === this._testCase.modeChangeErrorIndex
      ? new TestError(`the call ${index} of onModeChange fails`)
      : null
  }
}
