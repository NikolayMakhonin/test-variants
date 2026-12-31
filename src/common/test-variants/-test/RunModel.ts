import {
  type ClockMock,
  compareJsonLike,
  deepEqualJsonLike,
  formatAny,
} from '@flemist/simple-utils'
import type {
  BackwardModeConfig,
  ForwardModeConfig,
  ModeChangeEvent,
  ModeConfig,
} from '../types'
import { canModeTest } from './helpers/canModeTest'
import { getParallelLimit } from './helpers/getParallelLimit'
import type { Variant } from './helpers/getVariants'
import { isSameContent } from './helpers/isSameContent'
import { isShallowEqual } from './helpers/isShallowEqual'
import { isVariantLeftAfterError } from './helpers/isVariantLeftAfterError'
import { isLogEnabled, log } from './helpers/log'
import type { RunOptions, SavedVariantIndexed, TestArgs } from './types'

// More steps than any right run takes. The generators limit a run to 600 tests after its replay. In each round of its at
// most 3 modes, it makes at least one of them, so the tests and the turns of the modes are about 2400 steps
const STEPS_MAX = 3000

/** The modes of a run that sets no iterationModes, by the comment of this option */
const MODES_DEFAULT: readonly ModeConfig[] = [{ mode: 'forward' }]

export type RunModelOptions = {
  /** All variants of the run, in the order of the mode forward. The modes test only those that the template gives */
  variants: readonly Variant[]
  /** What the store of the run holds, the newest variant first */
  savedVariants: readonly SavedVariantIndexed[]
  /** Whether a saved variant has an arg without a template. The error about it ends the run before its first test */
  hasArgsWithoutTemplate: boolean
  runOptions: RunOptions
  /** Whether the async tests or the async callbacks around them take time */
  withDelay: boolean
  /** The clock of the run and of its tests */
  clock: ClockMock
}

/** The limits that a run and a mode have in common */
type Limits = Pick<RunOptions, 'limitTests' | 'limitTime'>

type ModeState = {
  config: ModeConfig
  /** The variants that #iterateMode gives for the mode. It keeps the position of the mode between its turns */
  variantIndexes: Generator<number | 'any' | null, never>
  /** The variant of the next test, once #findVariant has found it. An error can exclude it before the test begins */
  nextVariantIndex: number | 'any' | null
  /** How often the mode has completed its cycles */
  completedCount: number
  /** How many tests each variant has got from the mode, by the index of the variant */
  testCounts: number[]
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
 * A simple model of a run. It finds the steps of the run by the comments of TestVariantsRunOptions, from the list of
 * all variants. It throws when the run takes another step: begins a mode too early or too late, gives a test other
 * args, or ends at another moment.
 * A run begins with the replay, the tests of its saved variants, one at a time also in a parallel run. After the replay, the
 * model knows the steps of a parallel run only until the first error that limits the run. Then it checks the order of the
 * modes, the limits, that each test gets a variant that the errors allow, and that the run does not end too early
 */
export class RunModel {
  readonly #options: RunModelOptions
  readonly #isParallel: boolean
  /** The saved variant of each test of the replay, if none of them fails */
  readonly #replay: readonly SavedVariantIndexed[]
  readonly #modes: readonly ModeState[]
  /** The run ends when each of these modes has completed its cycles as often as #cycles says */
  readonly #countedModes: readonly ModeState[]
  readonly #cycles: number
  readonly #timeStart: number
  readonly #steps: Generator<Step, undefined>
  /** The mode that has the turn, or -1 before the first one */
  #modeIndex = -1
  /** The count of the tests that have begun in this turn */
  #turnTests = 0
  /** When the first of them has begun */
  #timeTurnStart: number | null = null
  /** The count of the tests that have begun in the run, also in the replay, and also the repeats of a failed test */
  #tests = 0
  /** How many of them have begun before the first mode */
  #replayTests = 0
  /** How many of them the modes have picked. Only these count for the limits of the run and for the function getSeed */
  #modeTests = 0
  /** The failed variant that comes first, or null. Its error is the best one, and limits the run */
  #bestErrorIndex: number | null = null
  /** The index of the test by which this variant has failed for the first time */
  #bestErrorTests: number | null = null
  /** When this test has failed */
  #timeBestError: number | null = null
  /** The indexes of the variants that each best error until now has left */
  #variantsLeft: readonly number[]
  /** Whether an abort from outside or an error of onModeChange has ended the run */
  #isAborted = false
  /**
   * When an abort, an error of onModeChange, the error of a variant, or that about args without a template has ended the run.
   * After this moment, no test begins, but the callbacks of a failed test still come
   */
  #timeInterrupted: number | null = null
  /** Since when the run can have aborted the signals of its tests, and after which moment it must have done so */
  #timeAbortMin = Infinity
  #timeAbortMax = Infinity
  /**
   * The failed tests that the run still handles, and one of which ends the run. This is the test that has failed first. If
   * several have failed in the same moment, it can be any of them, until the run saves the variant of one
   */
  readonly #firstFailedTests = new Set<number>()
  /** Whether the run has begun to save the variant whose error ends it */
  #hasSaved = false
  /** Counts the steps also where the model does not know them, to find a run that never ends */
  #stepsCount = 0
  /**
   * When a test of a parallel run has failed last with an error that limits the run. In the same moment, other tests can end
   * and begin in an unknown order, so after the first such error the model knows no steps. Later, no test begins until the
   * callbacks of the failed one have ended, and then the error limits the run
   */
  #timeParallelError: number | null = null

  constructor(options: RunModelOptions) {
    const { variants, savedVariants, runOptions, clock } = options
    this.#options = options
    this.#variantsLeft = variants
      .map((_, index) => index)
      .filter(o => this.#isAllowed(o))
    const { iterationModes, saveErrorVariants } = runOptions
    const attempts = saveErrorVariants
      ? (saveErrorVariants.attemptsPerVariant ?? 1)
      : 0
    this.#isParallel = getParallelLimit(runOptions.parallel) > 1
    this.#replay = savedVariants
      .filter(o => o.variantIndex >= 0)
      // The sort leaves those with the same indexes in the order of the store, such as one variant with several seeds, or
      // two that differ only in values that the template does not give
      .sort((a, b) =>
        compareJsonLike(
          variants[a.variantIndex].indexes,
          variants[b.variantIndex].indexes,
        ),
      )
      .flatMap(o => Array.from({ length: attempts }, () => o))
    this.#modes = (iterationModes?.length ? iterationModes : MODES_DEFAULT).map(
      config => ({
        config,
        variantIndexes: this.#iterateMode(config),
        nextVariantIndex: null,
        completedCount: 0,
        testCounts: variants.map(() => 0),
      }),
    )
    // Random modes do not count beside other modes. Alone, they go on until a limit of the run, or until each of them has had
    // so many turns as the option `cycles` says, if it is set. They are alone also if a 0 turns off each other mode
    const testingModes = this.#modes.filter(o => canModeTest(o.config))
    const sequentialModes = testingModes.filter(o => o.config.mode !== 'random')
    const hasSequentialModes = sequentialModes.length > 0
    this.#countedModes = hasSequentialModes ? sequentialModes : testingModes
    this.#cycles = runOptions.cycles ?? (hasSequentialModes ? 1 : Infinity)
    this.#timeStart = clock.time.value()
    if (options.hasArgsWithoutTemplate) {
      this.#timeInterrupted = this.#timeStart
    }
    this.#steps = this.#simulateRun()
  }

  onModeChange(event: ModeChangeEvent): void {
    const modeIndex = (this.#modeIndex + 1) % this.#modes.length
    const mode = this.#modes[modeIndex].config
    const tests = this.#tests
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
    this.#checkStep(
      `mode ${modeIndex} begins after ${tests} tests`,
      step => step?.type === 'mode',
    )
    if (this.isReplay) {
      this.#replayTests = tests
    }
    // Only now, because the model has found this step from the state of the turn before
    this.#modeIndex = modeIndex
    this.#turnTests = 0
    this.#timeTurnStart = null
  }

  /** Call when the run has picked the args of the next test. Checks them, and returns the index of their variant */
  onPick(args: TestArgs): number {
    const seedArgs = this.#getSeedArgs()
    // From the end, because with extendTemplates and without equals, the object of a class of a saved variant can come after
    // an equal one that the template makes anew at each call. A test with the saved object fits both variants, and the later
    // one is right
    const variantIndex = this.#options.variants.findLastIndex(o => {
      const expectedArgs: TestArgs = { ...o.args, ...seedArgs }
      for (const argKey of o.newObjectArgs) {
        // The test gets another object than the list of variants holds
        if (isSameContent(args[argKey], expectedArgs[argKey])) {
          expectedArgs[argKey] = args[argKey]
        }
      }
      return isShallowEqual(expectedArgs, args)
    })
    if (variantIndex < 0) {
      throw new Error(
        `[test][RunModel] the test ${this.#tests} gets the args ${formatAny(args)}; expected: a variant of the template with ${formatAny(seedArgs)}`,
      )
    }
    if (
      !this.isReplay &&
      (this.#isRunLimitReached() || this.#isTurnLimitReached())
    ) {
      throw new Error(
        `[test][RunModel] the test ${this.#tests} begins after a limit of the run or of the mode ${this.#modeIndex}`,
      )
    }
    const time = this.#options.clock.time.value()
    if (
      this.#timeParallelError != null &&
      time > this.#timeParallelError &&
      !this.#isAllowed(variantIndex)
    ) {
      throw new Error(
        `[test][RunModel] the test ${this.#tests} gets the variant ${variantIndex} after the best error, of the variant ${this.#bestErrorIndex}`,
      )
    }
    this.#checkStep(
      `the test ${this.#tests} gets the variant ${variantIndex}`,
      step =>
        step?.type === 'test' &&
        (step.variantIndex === 'any'
          ? this.#isAllowed(variantIndex)
          : step.variantIndex === variantIndex),
    )
    this.#tests++
    this.#turnTests++
    if (!this.isReplay) {
      this.#modeTests++
      this.#modes[this.#modeIndex].testCounts[variantIndex]++
    }
    // The time of a turn begins with its first test
    this.#timeTurnStart ??= time
    return variantIndex
  }

  /**
   * Call when the run repeats a failed test for a user who stays in the debugger. Such a test has an index like the others,
   * but the limits and the function getSeed leave it out
   */
  onRepeat(): void {
    if (this.hasAborted) {
      throw new Error(
        `[test][RunModel] the test ${this.#tests} repeats a failed one after the abort of the run`,
      )
    }
    this.#tests++
  }

  /**
   * Call when a variant fails, by its test or by a callback around a test that has not failed itself, before this one throws.
   * `tests` is the index of the test
   */
  onVariantError(variantIndex: number, tests: number): void {
    const time = this.#options.clock.time.value()
    if (this.#bestErrorIndex == null || variantIndex < this.#bestErrorIndex) {
      this.#bestErrorIndex = variantIndex
      this.#bestErrorTests = tests
      this.#timeBestError = time
    }
    this.#variantsLeft = this.#variantsLeft.filter(o => this.#isAllowed(o))
    if (this.#isParallel && !this.isReplay) {
      this.#timeParallelError = time
    }
    if (this.doesErrorEndRun) {
      this.#timeInterrupted ??= time
      if (time === this.#timeInterrupted && !this.#hasSaved) {
        this.#firstFailedTests.add(tests)
      }
    }
  }

  /**
   * Whether the run can take the error of this test as the one that ends it, or with findBestError as the best one until now.
   * Call it right after onVariantError. In a parallel run, a better error of the same moment does not exclude this one,
   * because the order in which the run handles the errors of one moment is unknown
   */
  canErrorCount(tests: number): boolean {
    if (this.doesErrorEndRun) {
      return this.#firstFailedTests.has(tests)
    }
    return (
      tests === this.#bestErrorTests ||
      (this.#isParallel &&
        this.#timeBestError === this.#options.clock.time.value())
    )
  }

  /** Call when the run begins to save the variant of this failed test */
  onSaveStart(tests: number): void {
    // Without findBestError, the run saves only the variant whose error ends it. So of all tests that have failed in the same
    // moment, it is this one
    if (this.doesErrorEndRun) {
      this.#hasSaved = true
      this.#firstFailedTests.clear()
      this.#firstFailedTests.add(tests)
    }
  }

  /** Call before an abort from outside. After it, no mode and no test should begin */
  onAbort(): void {
    this.#isAborted = true
    this.#timeInterrupted ??= this.#options.clock.time.value()
    // This abort reaches the signals of the tests at once
    this.#timeAbortMin = -Infinity
    this.#timeAbortMax = -Infinity
  }

  /** Call before onModeChange throws an error that ends the run. After it, no mode and no test should begin */
  onModeChangeError(): void {
    const time = this.#options.clock.time.value()
    this.#isAborted = true
    this.#timeInterrupted ??= time
    this.#timeAbortMin = Math.min(this.#timeAbortMin, time)
    this.#timeAbortMax = Math.min(this.#timeAbortMax, time)
  }

  /**
   * Call when the run is done with a failed test: after its last callback, or after its last repeat for the user in the
   * debugger, or if a callback has failed it, after its save
   */
  onVariantErrorEnd(tests: number): void {
    if (!this.#firstFailedTests.delete(tests)) {
      return
    }
    const time = this.#options.clock.time.value()
    this.#timeAbortMin = Math.min(this.#timeAbortMin, time)
    if (this.#firstFailedTests.size === 0) {
      this.#timeAbortMax = Math.min(this.#timeAbortMax, time)
    }
  }

  /**
   * Whether the run has aborted the signals of its tests, or null if this is unknown. After an error, the run aborts them a
   * little later, but before the clock moves
   */
  get hasAborted(): boolean | null {
    if (this.#options.clock.time.value() > this.#timeAbortMax) {
      return true
    }
    return this.#timeAbortMin === Infinity ? false : null
  }

  /** When an abort or an error has ended the run, or null */
  get timeInterrupted(): number | null {
    return this.#timeInterrupted
  }

  /** Whether the run has not begun its first mode yet. Until then, it tests the saved variants */
  get isReplay(): boolean {
    return this.#modeIndex < 0
  }

  /** Whether the test with this index is one of a saved variant */
  isReplayTest(tests: number): boolean {
    return this.isReplay || tests < this.#replayTests
  }

  /**
   * How the message can begin with which the run should reject, because its modes have made no test. Mostly, the list is
   * empty. It also is if the run rightly makes none: a 0 of the options turns its modes off, no variant is better than a
   * failed saved one, or an abort has ended the run
   */
  get noTestsErrors(): readonly string[] {
    const { runOptions, clock } = this.#options
    const { limitTime } = runOptions
    if (
      this.#isTurnedOff() ||
      this.isReplay ||
      this.#modeTests > 0 ||
      this.#bestErrorIndex != null ||
      this.#timeInterrupted != null
    ) {
      return []
    }
    const errors: string[] = []
    if (!this.#hasVariants()) {
      errors.push('[test-variants] the templates give no variant, ')
    }
    const duration = clock.time.value() - this.#timeStart
    if (limitTime != null && duration >= limitTime) {
      errors.push('[test-variants] limitTime (')
    }
    return errors
  }

  /** Gives the place of a saved variant in the store. `tests` is the index of its test in the replay */
  getSavedLocation(tests: number): string {
    return this.#replay[tests].location
  }

  /**
   * Whether the run ends when a variant fails at this moment. With findBestError it goes on, but after the error of a saved
   * variant only if useToFindBestError is on too
   */
  get doesErrorEndRun(): boolean {
    const { findBestError, saveErrorVariants } = this.#options.runOptions
    const useToFindBestError =
      saveErrorVariants && saveErrorVariants.useToFindBestError
    return !findBestError || (this.isReplay && !useToFindBestError)
  }

  /** Call after the end of the run */
  onRunEnd(): void {
    this.#checkTestCounts()
    const { runOptions, withDelay } = this.#options
    const hasTimeLimits =
      runOptions.limitTime != null ||
      this.#modes.some(o => o.config.limitTime != null)
    if (this.#isParallel && withDelay && hasTimeLimits) {
      // The run decided to end while its last tests still ran. The model would look at the limits only now, when one
      // more time limit can have passed
      return
    }
    this.#checkStep(
      `the run ends after ${this.#tests} tests`,
      step => step == null,
    )
  }

  /**
   * Checks at the end of a run that it has not ended too early. If neither an error, an abort, nor a limit has ended it, each
   * mode that counts has made all its cycles. In each cycle, it has tested every variant that no error has excluded. This also
   * holds after an error of a parallel run, when the model does not know the order of the tests any more
   */
  #checkTestCounts(): void {
    if (
      this.#timeInterrupted != null ||
      this.#isTurnedOff() ||
      this.#isRunLimitReached()
    ) {
      return
    }
    for (const mode of this.#countedModes) {
      const { config, testCounts } = mode
      if (config.mode === 'random') {
        this.#checkRandomTestsCount(mode)
        continue
      }
      const testsMin =
        this.#cycles * (config.cycles ?? 1) * (config.attemptsPerVariant ?? 1)
      const variantIndex = this.#variantsLeft.find(
        o => testCounts[o] < testsMin,
      )
      if (variantIndex != null) {
        throw new Error(
          `[test][RunModel] the run ends after ${testCounts[variantIndex]} tests of the variant ${variantIndex} in the mode ${formatAny(config)}; expected at least: ${testsMin}`,
        )
      }
    }
  }

  /**
   * Like #checkTestCounts for one random mode, which counts only if the run has no other modes. As long as a variant is left,
   * only the limits of the mode end its turns
   */
  #checkRandomTestsCount({ config, testCounts }: ModeState): void {
    const { limitTests, limitTime } = config
    // The time of a turn begins with its first test, and can end right after it
    const turnTestsMin = limitTime == null ? (limitTests ?? Infinity) : 1
    const testsMin = this.#cycles * turnTestsMin
    const tests = testCounts.reduce((a, b) => a + b, 0)
    if (this.#variantsLeft.length > 0 && tests < testsMin) {
      throw new Error(
        `[test][RunModel] the run ends after ${tests} tests of the mode ${formatAny(config)}; expected at least: ${testsMin}`,
      )
    }
  }

  /** The seed among the args that the next test should get, or no args if it should get none */
  #getSeedArgs(): TestArgs {
    const savedArgs: undefined | null | TestArgs = this.isReplay
      ? this.#replay.at(this.#tests)?.args
      : null
    if (savedArgs && 'seed' in savedArgs) {
      return { seed: savedArgs.seed }
    }
    if (!this.#options.runOptions.getSeed) {
      return {}
    }
    // The function getSeed of the randomized test gives the number that it gets. In the replay, this is 0
    return { seed: this.#modeTests }
  }

  #checkStep(
    event: string,
    isExpected: (step: Step | undefined) => boolean,
  ): void {
    if (isLogEnabled()) {
      log(`[test][RunModel] ${event}`)
    }
    this.#stepsCount++
    if (this.#stepsCount > STEPS_MAX) {
      throw new Error(
        `[test][RunModel] the run does not end after ${STEPS_MAX} steps`,
      )
    }
    // Without a step left, only the end of the run is expected
    if (this.#isAborted && !isExpected(undefined)) {
      throw new Error(`[test][RunModel] ${event}, after the abort of the run`)
    }
    if (this.#timeParallelError != null) {
      return
    }
    const step = this.#steps.next().value
    if (!isExpected(step)) {
      throw new Error(`[test][RunModel] ${event}; expected: ${formatAny(step)}`)
    }
  }

  *#simulateRun(): Generator<Step, undefined> {
    if (this.#options.hasArgsWithoutTemplate) {
      return
    }
    for (const { variantIndex } of this.#replay) {
      yield { type: 'test', variantIndex }
      if (this.#timeInterrupted != null) {
        return
      }
      if (this.#bestErrorIndex != null) {
        break
      }
    }
    yield* this.#simulateModes()
  }

  /** Gives the steps after the replay */
  *#simulateModes(): Generator<Step, undefined> {
    const countedModes = this.#countedModes
    const cycles = this.#cycles

    yield { type: 'mode' }
    if (countedModes.length === 0 || cycles === 0) {
      return
    }
    while (true) {
      yield* this.#simulateTurn(this.#modes[this.#modeIndex])
      if (this.#isOver()) {
        return
      }
      if (this.#modeIndex === this.#modes.length - 1) {
        // An error in the turn of another mode can have completed the cycle of a mode
        countedModes.forEach(o => this.#findVariant(o))
        if (countedModes.every(o => o.completedCount >= cycles)) {
          return
        }
      }
      yield { type: 'mode' }
    }
  }

  /** Gives the tests of one turn of the mode, until the next mode begins or the run ends */
  *#simulateTurn(mode: ModeState): Generator<Step, undefined> {
    if (!canModeTest(mode.config)) {
      return
    }
    const { completedCount } = mode
    while (!this.#isOver()) {
      const variantIndex = this.#findVariant(mode)
      if (mode.completedCount > completedCount || this.#isTurnLimitReached()) {
        if (mode.config.mode === 'random') {
          // It never completes a cycle by its variants, so each of its turns counts as one
          mode.completedCount++
        }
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
  #findVariant(mode: ModeState): number | 'any' {
    let variantIndex = mode.nextVariantIndex
    while (
      variantIndex == null ||
      (variantIndex !== 'any' && !this.#isAllowed(variantIndex))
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
  #isOver(): boolean {
    return (
      this.#timeInterrupted != null ||
      this.#isRunLimitReached() ||
      !this.#hasVariants()
    )
  }

  /** Whether a 0 of the options keeps every mode from making a test */
  #isTurnedOff(): boolean {
    const { limitTests, limitTime } = this.#options.runOptions
    return (
      this.#countedModes.length === 0 ||
      this.#cycles === 0 ||
      limitTests === 0 ||
      limitTime === 0
    )
  }

  #isRunLimitReached(): boolean {
    return this.#isLimitReached(
      this.#options.runOptions,
      this.#modeTests,
      this.#timeStart,
    )
  }

  #isTurnLimitReached(): boolean {
    return this.#isLimitReached(
      this.#modes[this.#modeIndex].config,
      this.#turnTests,
      this.#timeTurnStart,
    )
  }

  #isLimitReached(
    { limitTests, limitTime }: Limits,
    tests: number,
    timeStart: null | number,
  ): boolean {
    const time = this.#options.clock.time.value()
    return (
      (limitTests != null && tests >= limitTests) ||
      (limitTime != null && timeStart != null && time - timeStart >= limitTime)
    )
  }

  /**
   * Gives the index of each variant that the mode tests, one after another, over all its turns. A random mode gives
   * 'any', because it picks one of the variants that are left. null comes when a mode has completed its cycles
   */
  *#iterateMode(config: ModeConfig): Generator<number | 'any' | null, never> {
    while (true) {
      if (config.mode === 'random') {
        yield 'any'
      } else {
        for (let i = 0; i < (config.cycles ?? 1); i++) {
          yield* this.#iterateCycle(config)
        }
        yield null
      }
    }
  }

  *#iterateCycle(
    config: ForwardModeConfig | BackwardModeConfig,
  ): Generator<number, undefined> {
    const attempts = config.attemptsPerVariant ?? 1
    const { length } = this.#options.variants
    for (let i = 0; i < length; i++) {
      const variantIndex = config.mode === 'forward' ? i : length - 1 - i
      // An error can exclude the variant before its last attempt, also an error in the turn of another mode
      for (let j = 0; j < attempts && this.#isAllowed(variantIndex); j++) {
        yield variantIndex
      }
    }
  }

  #hasVariants(): boolean {
    return this.#options.variants.some((_, index) => this.#isAllowed(index))
  }

  /**
   * Whether the modes can test the variant: the template gives it, and the errors have left it. Without findBestError, an
   * error ends the run
   */
  #isAllowed(variantIndex: number): boolean {
    const { variants, runOptions } = this.#options
    const { findBestError } = runOptions
    const bestErrorIndex = this.#bestErrorIndex
    if (variants[variantIndex].isOnlySaved) {
      return false
    }
    if (bestErrorIndex == null || !findBestError) {
      return bestErrorIndex == null
    }
    return (
      isVariantLeftAfterError(
        variants,
        variantIndex,
        bestErrorIndex,
        findBestError.limitArgOnError,
        runOptions.equals,
      ) ||
      (variantIndex === bestErrorIndex && !!findBestError.includeErrorVariant)
    )
  }
}
