import {
  type ClockMock,
  deepEqualJsonLike,
  formatAny,
} from '@flemist/simple-utils'
import type {
  BackwardModeConfig,
  ForwardModeConfig,
  ModeChangeEvent,
  ModeConfig,
} from '../types'
import { getParallelLimit } from './helpers/getParallelLimit'
import type { Variant } from './helpers/getVariants'
import { isShallowEqual } from './helpers/isShallowEqual'
import { isVariantBetter } from './helpers/isVariantBetter'
import { isLogEnabled, log } from './helpers/log'
import type { RunOptions, TestArgs } from './types'

// More steps than any right run takes. In the longest one that the generators can make, one mode makes its 324 tests one
// by one in as many turns, and in each round two other modes make all their 162 tests. With the 3 modes that begin in each
// round, these are 324 x (3 + 1 + 2 x 162) = 106272 steps
const STEPS_MAX = 110_000

/** The modes of a run whose options name none, by the README */
const MODES_DEFAULT: readonly ModeConfig[] = [{ mode: 'forward' }]

export type RunModelOptions = {
  /** All variants of the template, in the order of the mode forward */
  variants: readonly Variant[]
  runOptions: RunOptions
  /** Whether the async tests take time */
  withDelay: boolean
  /** The clock of the run and of its tests */
  clock: ClockMock
}

/** The limits that a run and a mode have in common */
type Limits = Pick<RunOptions, 'limitTests' | 'limitTime'>

type ModeState = {
  config: ModeConfig
  /** The variants that _iterateMode gives for the mode. It keeps the position of the mode between its turns */
  variantIndexes: Generator<number | 'any' | null, never>
  /** The variant of the next test, once _findVariant has found it. An error can exclude it before the test begins */
  nextVariantIndex: number | 'any' | null
  /** How often the mode has completed its cycles */
  completedCount: number
}

/** What the run should do next: begin a mode, or start a test */
type Step =
  | { type: 'mode' }
  | {
      type: 'test'
      /** The index of the variant, or 'any' for each variant that is left */
      variantIndex: number | 'any'
    }

/**
 * A simple model of a run. It finds the steps of the run by the rules of the README, from the list of all variants. It
 * throws when the run takes another step: begins a mode too early or too late, gives a test other args, or ends at
 * another moment. In a parallel run, it knows the steps only until the first error that limits the run. After that, it
 * checks the order of the modes, the limits, and that each test gets a variant that the errors allow
 */
export class RunModel {
  private readonly _options: RunModelOptions
  private readonly _isParallel: boolean
  private readonly _modes: readonly ModeState[]
  private readonly _timeStart: number
  private readonly _steps: Generator<Step, undefined>
  /** The mode that has the turn, or -1 before the first one */
  private _modeIndex = -1
  /** The count of the tests that have begun in this turn */
  private _turnTests = 0
  /** When the first of them has begun */
  private _turnTimeStart: number | null = null
  /** The count of the tests that have begun in the run */
  private _tests = 0
  /**
   * The failed variants that no other failed variant is better than, one of which limits the run. Without parallel, this
   * is the last failed one. A parallel run handles errors in an unknown order, and with limitArgOnError two errors can
   * each exclude the variant of the other, so there can be several. A variant whose error limits nothing is left out
   */
  private _bestErrorIndexes: readonly number[] = []
  /** Whether an abort from outside or an error of onModeChange has ended the run */
  private _isAborted = false
  /** When an abort, an error of onModeChange, or without findBestError the error of a variant has ended the run */
  private _timeInterrupted: number | null = null
  /** Counts the steps also where the model does not know them, to find a run that never ends */
  private _stepsCount = 0
  /**
   * When a test of a parallel run has failed last with an error that limits the run. The run handles the error a little
   * later, but before the clock moves. Other tests can end and begin until then in an unknown order, so after the first
   * such error the model knows no steps
   */
  private _timeParallelError: number | null = null

  constructor(options: RunModelOptions) {
    const { runOptions, clock } = options
    const { iterationModes } = runOptions
    this._options = options
    this._isParallel = getParallelLimit(runOptions.parallel) > 1
    this._modes = (iterationModes?.length ? iterationModes : MODES_DEFAULT).map(
      config => ({
        config,
        variantIndexes: this._iterateMode(config),
        nextVariantIndex: null,
        completedCount: 0,
      }),
    )
    this._timeStart = clock.time.value()
    this._steps = this._simulateRun()
  }

  onModeChange(event: ModeChangeEvent): void {
    const modeIndex = (this._modeIndex + 1) % this._modes.length
    const mode = this._modes[modeIndex].config
    const tests = this._tests
    // Without modes in the options, the run makes an object of its own for the mode forward
    const isModeRight =
      mode === MODES_DEFAULT[0]
        ? deepEqualJsonLike(event.mode, mode)
        : event.mode === mode
    if (
      event.modeIndex !== modeIndex ||
      !isModeRight ||
      event.tests !== tests
    ) {
      throw new Error(
        `[test][RunModel] onModeChange gets ${formatAny(event)}; expected: ${formatAny({ mode, modeIndex, tests })}`,
      )
    }
    this._checkStep(
      `mode ${modeIndex} begins after ${tests} tests`,
      step => step?.type === 'mode',
    )
    // Only now, because the model has found this step from the state of the turn before
    this._modeIndex = modeIndex
    this._turnTests = 0
    this._turnTimeStart = null
  }

  /** Call when the run has picked the args of the next test. Checks them, and returns the index of their variant */
  onTest(args: TestArgs): number {
    const { variants, runOptions } = this._options
    // The function getSeed of the randomized test gives the count of the tests before this one
    const seedArgs: TestArgs = runOptions.getSeed ? { seed: this._tests } : {}
    const variantIndex = variants.findIndex(o => {
      // When the template makes the objects anew at each call, the test gets others than the list of variants holds
      const isEqual = o.hasNewObjects ? deepEqualJsonLike : isShallowEqual
      return isEqual({ ...o.args, ...seedArgs }, args)
    })
    if (variantIndex < 0) {
      throw new Error(
        `[test][RunModel] the test ${this._tests} gets the args ${formatAny(args)}; expected: a variant of the template with ${formatAny(seedArgs)}`,
      )
    }
    if (this._isRunLimitReached() || this._isTurnLimitReached()) {
      throw new Error(
        `[test][RunModel] the test ${this._tests} begins after a limit of the run or of the mode ${this._modeIndex}`,
      )
    }
    const time = this._options.clock.time.value()
    if (
      this._timeParallelError != null &&
      time > this._timeParallelError &&
      !this._isAllowed(variantIndex)
    ) {
      throw new Error(
        `[test][RunModel] the test ${this._tests} gets the variant ${variantIndex} after the errors of the variants ${formatAny(this._bestErrorIndexes)}`,
      )
    }
    this._checkStep(
      `the test ${this._tests} gets the variant ${variantIndex}`,
      step =>
        step?.type === 'test' &&
        (step.variantIndex === 'any'
          ? this._isAllowed(variantIndex)
          : step.variantIndex === variantIndex),
    )
    this._tests++
    this._turnTests++
    // The time of a turn begins with its first test
    this._turnTimeStart ??= time
    return variantIndex
  }

  /** Call when a test of the variant or a callback around it fails, before it throws */
  onError(variantIndex: number): void {
    const { variants, runOptions } = this._options
    const { findBestError } = runOptions
    if (
      findBestError &&
      !findBestError.equals &&
      variants[variantIndex].hasNewObjects
    ) {
      // The run looks for the variant among objects that the template makes anew, and does not find it. So the error
      // limits nothing, and changes no step of the run
      return
    }
    const indexes = this._bestErrorIndexes
    if (!indexes.some(o => this._isBetter(o, variantIndex))) {
      this._bestErrorIndexes = [
        ...indexes.filter(
          o => o !== variantIndex && !this._isBetter(variantIndex, o),
        ),
        variantIndex,
      ]
    }
    const time = this._options.clock.time.value()
    if (this._isParallel) {
      this._timeParallelError = time
    }
    if (!findBestError) {
      this._timeInterrupted ??= time
    }
  }

  /** Call before an abort from outside or an error of onModeChange. After it, no mode and no test should begin */
  onAbort(): void {
    this._isAborted = true
    this._timeInterrupted ??= this._options.clock.time.value()
  }

  /** When an abort or an error has ended the run, or null. With findBestError, an error does not end it */
  get timeInterrupted(): number | null {
    return this._timeInterrupted
  }

  /** Whether the errors of this variant are among the best ones that limit the run */
  isBestError(variantIndex: number): boolean {
    return this._bestErrorIndexes.includes(variantIndex)
  }

  /** Call after the end of the run */
  validateFinal(): void {
    const { runOptions, withDelay } = this._options
    const hasTimeLimits =
      runOptions.limitTime != null ||
      this._modes.some(o => o.config.limitTime != null)
    if (this._isParallel && withDelay && hasTimeLimits) {
      // The run decided to end while its last tests still ran. The model would look at the limits only now, when one
      // more time limit can have passed
      return
    }
    this._checkStep(
      `the run ends after ${this._tests} tests`,
      step => step == null,
    )
  }

  private _checkStep(
    event: string,
    isExpected: (step: Step | undefined) => boolean,
  ): void {
    if (isLogEnabled()) {
      log(`[test][RunModel] ${event}`)
    }
    this._stepsCount++
    if (this._stepsCount > STEPS_MAX) {
      throw new Error(
        `[test][RunModel] the run does not end after ${STEPS_MAX} steps`,
      )
    }
    // Without a step left, only the end of the run is expected
    if (this._isAborted && !isExpected(undefined)) {
      throw new Error(`[test][RunModel] ${event}, after the abort of the run`)
    }
    if (this._timeParallelError != null) {
      return
    }
    const step = this._steps.next().value
    if (!isExpected(step)) {
      throw new Error(`[test][RunModel] ${event}; expected: ${formatAny(step)}`)
    }
  }

  private *_simulateRun(): Generator<Step, undefined> {
    const sequentialModes = this._modes.filter(o => o.config.mode !== 'random')
    const hasSequentialModes = sequentialModes.length > 0
    // The run ends when each of these modes has completed its cycles as often as the option cycles of the run says.
    // Random modes have no cycles: alone, they go on until a limit of the run, and beside other modes they do not count
    const countedModes = (
      hasSequentialModes ? sequentialModes : this._modes
    ).filter(o => canModeTest(o.config))
    const cycles = hasSequentialModes
      ? (this._options.runOptions.cycles ?? 1)
      : Infinity

    yield { type: 'mode' }
    if (countedModes.length === 0 || cycles === 0) {
      return
    }
    while (true) {
      yield* this._simulateTurn(this._modes[this._modeIndex])
      if (this._isOver()) {
        return
      }
      if (this._modeIndex === this._modes.length - 1) {
        // An error in the turn of another mode can have completed the cycle of a mode
        countedModes.forEach(o => this._findVariant(o))
        if (countedModes.every(o => o.completedCount >= cycles)) {
          return
        }
      }
      yield { type: 'mode' }
    }
  }

  /** Gives the tests of one turn of the mode, until the next mode begins or the run ends */
  private *_simulateTurn(mode: ModeState): Generator<Step, undefined> {
    if (!canModeTest(mode.config)) {
      return
    }
    const { completedCount } = mode
    while (!this._isOver()) {
      const variantIndex = this._findVariant(mode)
      if (mode.completedCount > completedCount || this._isTurnLimitReached()) {
        return
      }
      mode.nextVariantIndex = null
      yield { type: 'test', variantIndex }
    }
  }

  /**
   * Finds the variant of the next test of the mode, and counts the cycles that the mode has completed before it. Call this
   * only when a variant is left
   */
  private _findVariant(mode: ModeState): number | 'any' {
    let variantIndex = mode.nextVariantIndex
    while (
      variantIndex == null ||
      (variantIndex !== 'any' && !this._isAllowed(variantIndex))
    ) {
      variantIndex = mode.variantIndexes.next().value
      if (variantIndex == null) {
        mode.completedCount++
      }
    }
    mode.nextVariantIndex = variantIndex
    return variantIndex
  }

  /** Whether an abort, a limit of the run, or an error ends it, or no variant is left */
  private _isOver(): boolean {
    return (
      this._timeInterrupted != null ||
      this._isRunLimitReached() ||
      !this._hasVariants()
    )
  }

  private _isRunLimitReached(): boolean {
    return this._isLimitReached(
      this._options.runOptions,
      this._tests,
      this._timeStart,
    )
  }

  private _isTurnLimitReached(): boolean {
    return this._isLimitReached(
      this._modes[this._modeIndex].config,
      this._turnTests,
      this._turnTimeStart,
    )
  }

  private _isLimitReached(
    { limitTests, limitTime }: Limits,
    tests: number,
    timeStart: null | number,
  ): boolean {
    const time = this._options.clock.time.value()
    return (
      (limitTests != null && tests >= limitTests) ||
      (limitTime != null && timeStart != null && time - timeStart >= limitTime)
    )
  }

  /**
   * Gives the index of each variant that the mode tests, one after another, over all its turns. A random mode gives
   * 'any', because it picks one of the variants that are left. null comes when a mode has completed its cycles
   */
  private *_iterateMode(
    config: ModeConfig,
  ): Generator<number | 'any' | null, never> {
    while (true) {
      if (config.mode === 'random') {
        yield 'any'
      } else {
        for (let i = 0; i < (config.cycles ?? 1); i++) {
          yield* this._iterateCycle(config)
        }
        yield null
      }
    }
  }

  private *_iterateCycle(
    config: ForwardModeConfig | BackwardModeConfig,
  ): Generator<number, undefined> {
    const attempts = config.attemptsPerVariant ?? 1
    const { length } = this._options.variants
    for (let i = 0; i < length; i++) {
      const variantIndex = config.mode === 'forward' ? i : length - 1 - i
      // An error can exclude the variant before its last attempt, also an error in the turn of another mode
      for (let j = 0; j < attempts && this._isAllowed(variantIndex); j++) {
        yield variantIndex
      }
    }
  }

  private _hasVariants(): boolean {
    return this._options.variants.some((_, index) => this._isAllowed(index))
  }

  /** Whether the errors let the run test the variant. Without findBestError, an error ends the run */
  private _isAllowed(variantIndex: number): boolean {
    const { findBestError } = this._options.runOptions
    const indexes = this._bestErrorIndexes
    if (indexes.length === 0 || !findBestError) {
      return indexes.length === 0
    }
    return indexes.some(
      o =>
        this._isBetter(variantIndex, o) ||
        (o === variantIndex && !!findBestError.includeErrorVariant),
    )
  }

  private _isBetter(variantIndex: number, errorVariantIndex: number): boolean {
    const { variants, runOptions } = this._options
    return isVariantBetter(
      variants,
      variantIndex,
      errorVariantIndex,
      runOptions.findBestError?.limitArgOnError,
    )
  }
}

/** Whether the mode ever makes a test */
function canModeTest(config: ModeConfig): boolean {
  return (
    config.limitTests !== 0 &&
    (config.mode === 'random' ||
      (config.cycles !== 0 && config.attemptsPerVariant !== 0))
  )
}
