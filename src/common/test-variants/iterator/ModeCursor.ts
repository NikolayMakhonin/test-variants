import type { Obj } from '@flemist/simple-utils'
import type { ModeConfig, ModeType, SequentialModeConfig } from '../types'
import { getNearIndexes } from './helpers/getNearIndexes'
import type { FailedVariant } from './types'
import { VariantCursor, type VariantCursorOptions } from './VariantCursor'

const MODE_TYPES: readonly ModeType[] = ['forward', 'backward', 'random']

/**
 * Like VariantCursor, but moves in the order of a mode, and begins anew after the last variant. It stays at each variant
 * for all its attempts, and counts the cycles
 */
export class ModeCursor<Args extends Obj> {
  readonly config: ModeConfig
  /** Whether the mode ever makes a test. With 0 as limitTests, cycles, or attemptsPerVariant, it makes none */
  readonly canTest: boolean
  readonly #attemptsPerVariant: number
  readonly #cycles: number
  readonly #cursor: VariantCursor<Args>
  /** How many tests of the variant at the cursor have begun */
  #attempts = 0
  /** How many of its cycles the mode has made. After the last one, it counts from 0 again */
  #cyclesCount = 0
  #completedCount = 0
  /** The indexes of the variants near the best failed one. Without an error or without nearBestError, there are none */
  #nearIndexes: readonly (readonly number[])[] = []
  /** How many moves have gone to them since this error */
  #nearMovesCount = 0

  constructor(config: ModeConfig, cursorOptions: VariantCursorOptions<Args>) {
    // A program without types can pass any text
    if (!MODE_TYPES.includes(config.mode)) {
      throw new Error(
        `[test-variants] mode (${config.mode}) should be one of: ${MODE_TYPES.join(', ')}`,
      )
    }
    this.config = config
    // A random mode has neither of these two options. It never completes a cycle, because it always finds a variant
    const { attemptsPerVariant, cycles }: SequentialModeConfig = config
    this.#attemptsPerVariant = attemptsPerVariant ?? 1
    this.#cycles = cycles ?? 1
    this.canTest =
      this.#attemptsPerVariant > 0 &&
      this.#cycles > 0 &&
      (config.limitTests ?? Infinity) > 0
    this.#cursor = new VariantCursor(cursorOptions)
  }

  /** How often the mode has made all its cycles */
  get completedCount(): number {
    return this.#completedCount
  }

  /** The args that findVariant has picked last. If a template function throws, it has got these args */
  get args(): Args {
    return this.#cursor.args
  }

  /**
   * The indexes of the values of the variant that findVariant has found last. Each move changes this list, so copy it to
   * keep them
   */
  get indexes(): readonly number[] {
    return this.#cursor.indexes
  }

  /** Leaves only the variants before this failed one */
  setLimit(failedVariant: FailedVariant): void {
    this.#cursor.setLimit(failedVariant)
    if (this.config.mode === 'random' && this.config.nearBestError) {
      this.#nearIndexes = getNearIndexes(failedVariant.indexes)
      this.#nearMovesCount = 0
    }
  }

  /**
   * Finds the variant of the next test. This is the last one again, as long as it has attempts left and no limit excludes
   * it. Returns false if no variant is left
   */
  findVariant(): boolean {
    if (this.#attempts < this.#attemptsPerVariant && this.#cursor.isAllowed()) {
      return true
    }
    this.#attempts = 0
    if (this.#move()) {
      return true
    }
    // The mode has gone through all variants, so its next cycle begins. If it finds no variant either, none is left
    if (!this.#move()) {
      return false
    }
    this.#cyclesCount++
    if (this.#cyclesCount >= this.#cycles) {
      this.#cyclesCount = 0
      this.#completedCount++
    }
    return true
  }

  /** Counts a test of the variant that findVariant has found, and gives its args */
  beginTest(): Args {
    this.#attempts++
    // A copy, because the test can still run when the cursor moves on
    return { ...this.#cursor.args }
  }

  #move(): boolean {
    switch (this.config.mode) {
      case 'forward':
        return this.#cursor.moveToNext()
      case 'backward':
        return this.#cursor.moveToPrev()
      // Only random is left, because the constructor lets no other mode through
      default:
        return this.#moveNear() || this.#cursor.moveToRandom()
    }
  }

  /**
   * Moves to the next one of the variants near the best failed one. Returns false if there is none, and also by chance, so
   * that random variants come between them
   */
  #moveNear(): boolean {
    const variantsCount = this.#nearIndexes.length
    // The chance is 1 right after an error, a half when each near variant has come once, and falls further with each move.
    // So a better error near the best one comes soon, and one elsewhere hardly later than by random variants alone
    if (
      variantsCount === 0 ||
      Math.random() * (variantsCount + this.#nearMovesCount) >= variantsCount
    ) {
      return false
    }
    const indexes = this.#nearIndexes[this.#nearMovesCount % variantsCount]
    this.#nearMovesCount++
    return this.#cursor.moveToNear(indexes)
  }
}
