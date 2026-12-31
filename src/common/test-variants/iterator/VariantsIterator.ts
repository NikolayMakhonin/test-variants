import type { IClock, IClockTime, Obj } from '@flemist/simple-utils'
import type {
  ArgsWithSeed,
  BaseModeConfig,
  ModeConfig,
  TestVariantsRunOptions,
} from '../types'
import { extendTemplates, getArgNamesWithoutTemplate } from './helpers/template'
import { ModeCursor } from './ModeCursor'
import type {
  FailedVariant,
  TemplateVariant,
  TestVariantsTemplates,
} from './types'
import { VariantCursor, type VariantCursorOptions } from './VariantCursor'

export type VariantsIteratorOptions<Args extends Obj> =
  VariantCursorOptions<Args> &
    Pick<
      TestVariantsRunOptions<Args>,
      'iterationModes' | 'cycles' | 'limitTests' | 'limitTime' | 'getSeed'
    > & {
      clockInternal: IClock
    }

const MODES_DEFAULT: readonly ModeConfig[] = [{ mode: 'forward' }]

/**
 * Gives the args of one test of a run after another. The modes take turns in this, and end the run, as the options say.
 * After an error, only the variants come that can give a better one
 */
export class VariantsIterator<Args extends Obj> {
  readonly #options: VariantsIteratorOptions<Args>
  readonly #clockTime: IClockTime
  readonly #timeStart: number
  readonly #templates: TestVariantsTemplates<Args>
  /** Finds the variants of findByArgs and of addError, so that the cursors of the modes keep their places */
  readonly #searchCursor: VariantCursor<Args>
  readonly #modes: readonly ModeCursor<Args>[]
  /** The modes whose cycles decide when the run ends */
  readonly #countedModes: readonly ModeCursor<Args>[]
  /** How often each of these modes has to make its cycles */
  readonly #cycles: number
  /** Whether the modes can make a test at all. With a 0 as a limit or as the cycles of the run, they make none */
  readonly #canTest: boolean
  /** Whether addError has got an error */
  #hasError = false
  /** The mode that has searched a variant last */
  #modeLast: ModeCursor<Args>
  /** How many tests have begun */
  #tests = 0
  #modeIndex = 0
  /** How many tests have begun in this turn of the mode */
  #turnTests = 0
  /** When the first of them has begun */
  #timeTurnStart: number | null = null
  /** Whether the modes have made their cycles, or no variant is left */
  #hasEnded: boolean

  constructor(options: VariantsIteratorOptions<Args>) {
    this.#options = options
    this.#clockTime = options.clockInternal.time
    this.#timeStart = this.#clockTime.value()

    // A copy, because extendTemplates changes it, and the object of the user should stay as it is
    this.#templates = { ...options.templates }
    const cursorOptions = { ...options, templates: this.#templates }
    // The best error is that of the variant that comes first. limitArgOnError only leaves variants out of the next tests,
    // while a test of such a variant can still run at the time of an error in a parallel run, and fail later
    this.#searchCursor = new VariantCursor({
      ...cursorOptions,
      limitArgOnError: false,
    })
    const { iterationModes } = options
    this.#modes = (iterationModes?.length ? iterationModes : MODES_DEFAULT).map(
      config => new ModeCursor(config, cursorOptions),
    )
    this.#modeLast = this.#modes[0]

    // Random modes have no cycles. Beside other modes they do not count, and alone they go on until a limit of the run
    const modesWithCycles = this.#modes.filter(o => o.config.mode !== 'random')
    const hasCycles = modesWithCycles.length > 0
    this.#countedModes = (hasCycles ? modesWithCycles : this.#modes).filter(
      o => o.canTest,
    )
    this.#cycles = hasCycles ? (options.cycles ?? 1) : Infinity
    this.#canTest =
      this.#countedModes.length > 0 &&
      [this.#cycles, options.limitTests, options.limitTime].every(
        o => o == null || o > 0,
      )
    this.#hasEnded = !this.#canTest
  }

  /** The mode that has the turn */
  get mode(): ModeConfig {
    return this.#modes[this.#modeIndex].config
  }

  /** The index of this mode in iterationModes */
  get modeIndex(): number {
    return this.#modeIndex
  }

  /** The args that the search for a variant has picked last. If a template function throws, it has got these args */
  get args(): Args {
    return this.#modeLast.args
  }

  /**
   * The indexes of the values of the variant that next has given last. The next call of next changes this list, so copy
   * it before to keep them. addError needs them if the test of this variant fails
   */
  get indexes(): readonly number[] {
    return this.#modeLast.indexes
  }

  /**
   * Gives the args of the next test, with a seed if the run has getSeed. Returns null when the turn of the mode is over.
   * Call nextMode then
   */
  next(): ArgsWithSeed<Args> | null {
    if (this.#isOver()) {
      return null
    }
    const mode = this.#modes[this.#modeIndex]
    const { completedCount } = mode
    // Before the limits of the turn, because the search finds out that the mode has made its cycles or that no variant is
    // left, also when the turn can make no further test
    this.#findVariant(mode)
    if (
      !this.#hasEnded &&
      mode.canTest &&
      mode.completedCount === completedCount &&
      !this.#isLimitReached(mode.config, this.#turnTests, this.#timeTurnStart)
    ) {
      return this.#beginTest(mode)
    }
    if (this.#modeIndex === this.#modes.length - 1) {
      this.#endRound()
    }
    return null
  }

  /** Begins the turn of the next mode, after the last one that of the first one. Returns false if the run is over */
  nextMode(): boolean {
    if (this.#isOver()) {
      return false
    }
    this.#modeIndex = (this.#modeIndex + 1) % this.#modes.length
    this.#turnTests = 0
    this.#timeTurnStart = null
    return true
  }

  /**
   * Throws if the run is over and its modes have made no test, because a run that checks nothing should not pass. But this
   * is right if a 0 of the options turns its modes off, or if no variant is left that is better than one with an error
   */
  throwIfNoTests(): void {
    if (this.#tests > 0 || this.#hasError || !this.#canTest) {
      return
    }
    // A cycle ends only after its tests, so without one, the search has found no variant
    throw new Error(
      this.#hasEnded
        ? '[test-variants] the templates give no variant, so the run has made no test'
        : `[test-variants] limitTime (${this.#options.limitTime}ms) has passed before the first test of the modes. The tests of the saved variants take their time from it too`,
    )
  }

  /**
   * Adds the error of a failed test, and returns whether it is the best one now. It is so if its variant comes before
   * that of the best error until now, or if there was none. The iterator then gives only variants that can give a better
   * one. The argument holds the indexes of the variant: a copy of `indexes` from right after next has given its args, or
   * those that findByArgs has given. The iterator keeps this list
   */
  addError(indexes: readonly number[]): boolean {
    if (this.#searchCursor.moveToIndexes(indexes)) {
      const failedVariant: FailedVariant = {
        // The cursor stands at the failed variant now, so it has the lists of this variant. A copy of the list of these
        // lists, because the next move of the cursor puts the lists of another variant into it
        argValues: [...this.#searchCursor.argValues],
        indexes,
      }
      this.#searchCursor.setLimit(failedVariant)
      for (const mode of this.#modes) {
        mode.setLimit(failedVariant)
      }
    } else if (this.#hasError) {
      return false
    }
    // Without an error before, no limit has excluded the variant, so a template function no longer gives the values that it
    // has given for this test. Such an error limits nothing, but it should not be lost
    this.#hasError = true
    return true
  }

  /** Gives the names of these args that have no template. The seed needs none, because it comes from getSeed */
  getArgNamesWithoutTemplate(args: ArgsWithSeed<Args>): string[] {
    return getArgNamesWithoutTemplate(this.#templates, args)
  }

  /**
   * Finds the variant with these args, all of which need a template, except the seed. If an arg of the templates is missing
   * or undefined, the variant has undefined there if the template gives it, and otherwise the first value. Returns null if
   * the templates do not give one of the other values, or if the error of the variant could not be the best one
   */
  findByArgs(args: ArgsWithSeed<Args>): TemplateVariant<Args> | null {
    const cursor = this.#searchCursor
    if (!cursor.moveTo(args)) {
      return null
    }
    // Only the seed stays from the given args, because each other arg has a template
    return { args: { ...args, ...cursor.args }, indexes: [...cursor.indexes] }
  }

  /**
   * Adds the values of the variants to the templates that do not have them. Call this before the first test, because a cycle
   * that has begun can go on without the new values
   */
  extendTemplates(variants: readonly Args[]): void {
    extendTemplates(this.#templates, variants, this.#options.equals)
  }

  /** Finds the variant of the next test of the mode. If none is left, the run is over */
  #findVariant(mode: ModeCursor<Args>): void {
    this.#modeLast = mode
    if (!mode.findVariant()) {
      this.#hasEnded = true
    }
  }

  /** Counts the test of the variant that the mode has found, and gives its args */
  #beginTest(mode: ModeCursor<Args>): ArgsWithSeed<Args> {
    const args: ArgsWithSeed<Args> = mode.beginTest()
    const { getSeed } = this.#options
    if (getSeed) {
      args.seed = getSeed({ tests: this.#tests })
    }
    this.#tests++
    this.#turnTests++
    // The time of a turn begins with its first test. So limitTime never ends a turn without a test, and the cycles go on
    // also when onModeChange takes longer than limitTime
    this.#timeTurnStart ??= this.#clockTime.value()
    return args
  }

  /** After the turn of the last mode, ends the run if each mode that counts has made its cycles as often as needed */
  #endRound(): void {
    for (const mode of this.#countedModes) {
      // An error in the turn of another mode can have excluded all variants that this mode had left in its cycle
      this.#findVariant(mode)
    }
    if (this.#countedModes.every(o => o.completedCount >= this.#cycles)) {
      this.#hasEnded = true
    }
  }

  #isOver(): boolean {
    return (
      this.#hasEnded ||
      this.#isLimitReached(this.#options, this.#tests, this.#timeStart)
    )
  }

  /** Whether the run or a turn has reached one of its limits, by its tests and by the time when it has begun */
  #isLimitReached(
    { limitTests, limitTime }: BaseModeConfig,
    tests: number,
    timeStart: number | null,
  ): boolean {
    return (
      (limitTests != null && tests >= limitTests) ||
      (limitTime != null &&
        timeStart != null &&
        this.#clockTime.value() - timeStart >= limitTime)
    )
  }
}
