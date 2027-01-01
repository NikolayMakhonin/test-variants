import {
  compareJsonLike,
  type IClock,
  type IClockTime,
  type Obj,
} from '@flemist/simple-utils'
import type {
  ArgsWithSeed,
  BaseModeConfig,
  ModeConfig,
  TestVariantsRunOptionsBase,
} from '../types'
import { getArgValues, restrictTemplateArgs } from './helpers/template'
import { ModeCursor } from './ModeCursor'
import type { TemplateVariant, TestVariantsTemplates } from './types'
import type { VariantCursorOptions } from './VariantCursor'

export type VariantsIteratorOptions<Args extends Obj> =
  VariantCursorOptions<Args> &
    Pick<
      TestVariantsRunOptionsBase<Args>,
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
  /** Those of the options, but each function gets only the args before its own one, and a read of any other arg throws */
  readonly templates: Readonly<TestVariantsTemplates<Args>>
  readonly #options: VariantsIteratorOptions<Args>
  readonly #clockTime: IClockTime
  readonly #timeStart: number
  readonly #modes: readonly ModeCursor<Args>[]
  /** Whether the run has a mode `forward` or `backward` that a 0 of its options does not turn off */
  readonly #hasSequentialModes: boolean
  /** The modes whose cycles decide when the run ends */
  readonly #countedModes: readonly ModeCursor<Args>[]
  /** How often each of these modes has to make its cycles. With random modes alone, how many turns each of them has */
  readonly #cycles: number
  /** How often the last mode of the list has ended its turn */
  #roundsCount = 0
  /** Whether the modes can make a test at all. With a 0 as a limit or as the cycles of the run, they make none */
  readonly #canTest: boolean
  /** The indexes of the variant with the best error, or null if addError has got none */
  #bestErrorIndexes: readonly number[] | null = null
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

    this.templates = restrictTemplateArgs(options.templates)
    const cursorOptions = { ...options, templates: this.templates }
    const { iterationModes } = options
    this.#modes = (iterationModes?.length ? iterationModes : MODES_DEFAULT).map(
      config => new ModeCursor(config, cursorOptions),
    )
    this.#modeLast = this.#modes[0]

    // A mode that a 0 turns off counts as missing. A random mode has no cycles, so beside other modes, it does not count
    // either. Random modes alone go on until a limit of the run, and the option `cycles` is such a limit only if it is given
    const testingModes = this.#modes.filter(o => o.canTest)
    const sequentialModes = testingModes.filter(o => o.config.mode !== 'random')
    this.#hasSequentialModes = sequentialModes.length > 0
    this.#countedModes = this.#hasSequentialModes
      ? sequentialModes
      : testingModes
    this.#cycles = options.cycles ?? (this.#hasSequentialModes ? 1 : Infinity)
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
    if (this.#tests > 0 || this.#bestErrorIndexes || !this.#canTest) {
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
   * Adds the error of a failed variant, and returns whether it is the best one now. It is so if the variant comes before
   * that of the best error until now, or if there was none. The iterator then gives only variants that can give a better
   * one. For a variant that next has given, `indexes` is a copy of those of the iterator from right after that
   */
  addError({ args, indexes }: TemplateVariant<Args>): boolean {
    // The option limitArgOnError has no say in this. It only leaves variants out of the next tests, while in a parallel run,
    // a test of such a variant can still run at the time of the error, and fail later
    if (
      this.#bestErrorIndexes &&
      compareJsonLike(indexes, this.#bestErrorIndexes) >= 0
    ) {
      return false
    }
    this.#bestErrorIndexes = indexes
    const argValues = getArgValues(this.templates, args)
    for (const mode of this.#modes) {
      mode.setLimit({ argValues, indexes })
    }
    return true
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
      args.seed = getSeed({ seedIndex: this.#tests })
    }
    this.#tests++
    this.#turnTests++
    // The time of a turn begins with its first test. So limitTime never ends a turn without a test, and the cycles go on
    // also when onModeChange takes longer than limitTime
    this.#timeTurnStart ??= this.#clockTime.value()
    return args
  }

  /**
   * After the turn of the last mode, ends the run if each mode that counts has made its cycles as often as needed. With
   * random modes alone, each round is one turn of each mode, which a limit of this mode has ended
   */
  #endRound(): void {
    this.#roundsCount++
    for (const mode of this.#countedModes) {
      // An error in the turn of another mode can have excluded all variants that this mode had left in its cycle
      this.#findVariant(mode)
    }
    const isCompleted = this.#hasSequentialModes
      ? this.#countedModes.every(o => o.completedCount >= this.#cycles)
      : this.#roundsCount >= this.#cycles
    if (isCompleted) {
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
