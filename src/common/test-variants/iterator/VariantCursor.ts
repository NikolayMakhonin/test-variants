import type { Obj } from '@flemist/simple-utils'
import { findValueIndex } from './helpers/findValueIndex'
import type { ArgName, FailedVariant, TestVariantsTemplates } from './types'
import { VariantLimit, type VariantLimitOptions } from './VariantLimit'

type ArgValue<Args extends Obj> = Args[ArgName<Args>]

export type VariantCursorOptions<Args extends Obj> = VariantLimitOptions & {
  templates: TestVariantsTemplates<Args>
}

/**
 * Stands at one of the variants of the templates, and moves to another one, like the cursor of a database among its rows.
 * The variants have the order of the mode `forward`. At first, the cursor stands at no variant
 */
export class VariantCursor<Args extends Obj> {
  /** The args of the variant. Without one, each is undefined. A move changes this object, so copy it to keep them */
  readonly args = {} as Args
  readonly #options: VariantCursorOptions<Args>
  readonly #argNames: readonly ArgName<Args>[]
  /** The values that the template of each arg has given for the values of the args before it */
  readonly #argValues: (readonly ArgValue<Args>[])[] = []
  /** For each arg, the index of the last of these values that the limit allows, or -1 for none */
  readonly #maxIndexes: number[] = []
  /** The indexes of the values of the args. In the middle of a move, only the first args have a value */
  readonly #indexes: number[] = []
  /** Whether the cursor stands at a variant. If the templates have no args, #indexes is empty at their one variant too */
  #isAtVariant = false
  /** Limits the moves after setLimit has given it a failed variant */
  readonly #limit: VariantLimit<Args>
  /** The index of the first arg whose value a new limit excludes, or -1 */
  #excludedArgIndex = -1

  constructor(options: VariantCursorOptions<Args>) {
    this.#options = options
    this.#argNames = Object.keys(options.templates) as ArgName<Args>[]
    this.#limit = new VariantLimit(options, this.#argNames)
  }

  /**
   * The index of the value of each arg among the values that its template gives. Without a variant, the list is empty.
   * Each move changes this list, so copy it to keep the indexes
   */
  get indexes(): readonly number[] {
    return this.#indexes
  }

  /**
   * Leaves only the variants before this failed one. The cursor keeps its place, also if the limit excludes the variant
   * there. It keeps the object of the failed variant, so this object should not change later
   */
  setLimit(failedVariant: FailedVariant): void {
    this.#limit.failedVariant = failedVariant
    this.#excludedArgIndex = -1
    // The new limit changes the last allowed value of each arg that has a value now
    for (let i = 0, len = this.#indexes.length; i < len; i++) {
      const maxIndex = this.#limit.calcMaxIndex(
        i,
        this.#argValues[i],
        this.#indexes,
      )
      this.#maxIndexes[i] = maxIndex
      // The next move takes the values of this arg and of the args after it away, and finds their last allowed ones anew
      // when it gives them values again
      if (this.#indexes[i] > maxIndex) {
        this.#excludedArgIndex = i
        break
      }
    }
  }

  /** Whether the cursor stands at a variant that the limit allows */
  isAllowed(): boolean {
    return (
      this.#isAtVariant &&
      this.#excludedArgIndex < 0 &&
      !this.#limit.isFailedVariant(this.#indexes)
    )
  }

  /**
   * Moves to the next variant that the limit allows, or without a variant to the first one. Returns false if there is
   * none. The cursor then stands at no variant
   */
  moveToNext(): boolean {
    return this.#move(1)
  }

  /** Like moveToNext, but moves to the variant before, or without a variant to the last one */
  moveToPrev(): boolean {
    return this.#move(-1)
  }

  /**
   * Moves to a random variant that the limit allows. Each arg gets a random one of its values that lead to such a
   * variant. Returns false if there is none. The cursor then stands at no variant
   */
  moveToRandom(): boolean {
    this.#cut(0)
    this.#isAtVariant = this.#fillRandomly()
    return this.#isAtVariant
  }

  /**
   * Moves to the variant whose values have these indexes in the lists of the failed variant of setLimit. Before the first
   * setLimit, these are the indexes in the lists that the templates give. If a template function gives another list for the
   * args before, the arg gets the same value there, at its first place. If the list lacks the value, the arg gets the one
   * with the same index, or the last one of a shorter list. Returns false if there is no such variant, or if the limit
   * excludes it. The cursor then stands at no variant
   */
  moveToNear(indexes: readonly number[]): boolean {
    const argsCount = this.#argNames.length
    this.#cut(0)
    for (let i = 0; i < argsCount; i++) {
      this.#calcNextArgValues()
      const index = this.#findNearIndex(i, indexes[i])
      // For an empty list, the index is -1
      if (index < 0 || index > this.#maxIndexes[i]) {
        break
      }
      this.#push(index)
    }
    this.#isAtVariant = this.#indexes.length === argsCount
    if (!this.isAllowed()) {
      this.#cut(0)
      this.#isAtVariant = false
    }
    return this.#isAtVariant
  }

  /** Finds the index in the present list of the arg for one in its list of the failed variant, as moveToNear says */
  #findNearIndex(argIndex: number, failedIndex: number): number {
    const values: readonly unknown[] = this.#argValues[argIndex]
    const failedValues =
      this.#limit.failedVariant?.argValues[argIndex] ?? values
    // An index after those of the failed list is that of a value that only a saved variant has, so no list has it
    const index =
      failedValues === values || failedIndex >= failedValues.length
        ? failedIndex
        : findValueIndex(
            values,
            failedValues[failedIndex],
            this.#options.equals,
          )
    return Math.min(index < 0 ? failedIndex : index, values.length - 1)
  }

  /** Moves to the nearest allowed variant, forward with the step 1, and backward with -1 */
  #move(step: 1 | -1): boolean {
    // Whether the first arg without a value begins with its first one, before any other arg goes on to its next value
    let isArgNew = !this.#isAtVariant
    if (this.#excludedArgIndex >= 0) {
      // The limit excludes the value of this arg and all its later ones. Backward, the arg begins anew with its last value
      // that is left. Forward, it has none left, so the arg before it goes on
      this.#cut(this.#excludedArgIndex)
      isArgNew = step < 0
    }
    this.#isAtVariant = false
    while (!this.#isAtVariant && (isArgNew || this.#stepLastArg(step))) {
      this.#isAtVariant = this.#fill(step)
      isArgNew = false
    }
    return this.#isAtVariant
  }

  /** Gives each arg without a value its first one in this direction. Returns false if this gives no allowed variant */
  #fill(step: 1 | -1): boolean {
    while (this.#indexes.length < this.#argNames.length) {
      this.#calcNextArgValues()
      const maxIndex = this.#maxIndexes[this.#indexes.length]
      if (maxIndex < 0) {
        return false
      }
      this.#push(step > 0 ? 0 : maxIndex)
    }
    return !this.#limit.isFailedVariant(this.#indexes)
  }

  /**
   * Gives the last arg that has a further value in this direction this value, and takes the values of the args after it
   * away. Returns false if there is no such arg, and then no arg has a value
   */
  #stepLastArg(step: 1 | -1): boolean {
    while (this.#indexes.length > 0) {
      const index = this.#pop() + step
      if (index >= 0 && index <= this.#maxIndexes[this.#indexes.length]) {
        this.#push(index)
        return true
      }
    }
    return false
  }

  /** Gives each arg without a value a random one. Returns false if no values of these args give an allowed variant */
  #fillRandomly(): boolean {
    const argIndex = this.#indexes.length
    if (argIndex === this.#argNames.length) {
      return !this.#limit.isFailedVariant(this.#indexes)
    }
    this.#calcNextArgValues()
    const valuesCount = this.#maxIndexes[argIndex] + 1
    // Its first `count` items are the indexes that are not tried yet. The list is made only after a value has led to no
    // variant, because most often the first one leads to a variant
    let untried: number[] | null = null
    for (let count = valuesCount; count > 0; count--) {
      const i = Math.floor(Math.random() * count)
      this.#push(untried ? untried[i] : i)
      if (this.#fillRandomly()) {
        return true
      }
      this.#pop()
      untried ??= Array.from({ length: valuesCount }, (_, index) => index)
      untried[i] = untried[count - 1]
    }
    return false
  }

  /**
   * Gets the values of the first arg without a value from its template, and finds the last of them that the limit allows.
   * This index holds until the limit or the values of the args before change, so the moves read it at each of their
   * steps. Finding it anew there can take a comparison of the whole list with that of the failed variant
   */
  #calcNextArgValues(): void {
    const argIndex = this.#indexes.length
    const template = this.#options.templates[this.#argNames[argIndex]]
    const values: readonly ArgValue<Args>[] =
      typeof template === 'function' ? template(this.args) : template
    this.#argValues[argIndex] = values
    this.#maxIndexes[argIndex] = this.#limit.calcMaxIndex(
      argIndex,
      values,
      this.#indexes,
    )
  }

  /** Gives the first arg without a value the one with this index */
  #push(index: number): void {
    const argIndex = this.#indexes.length
    this.#indexes.push(index)
    this.args[this.#argNames[argIndex]] = this.#argValues[argIndex][index]
  }

  /** Takes the value of the last arg away, and returns its index */
  #pop(): number {
    const argIndex = this.#indexes.length - 1
    const index = this.#indexes[argIndex]
    this.#indexes.pop()
    // If a template function throws, the log shows this object, so it should not hold a value of the variant before
    this.args[this.#argNames[argIndex]] = undefined as ArgValue<Args>
    return index
  }

  /** Leaves only the first args with a value, among them none that the limit excludes */
  #cut(argsCount: number): void {
    while (this.#indexes.length > argsCount) {
      this.#pop()
    }
    this.#excludedArgIndex = -1
  }
}
