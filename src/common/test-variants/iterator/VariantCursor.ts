import type { Obj } from '@flemist/simple-utils'
import type { Equals, LimitArgOnError } from '../types'
import { findValueIndex } from './helpers/findValueIndex'
import type { ArgName, TestVariantsTemplates } from './types'

type ArgValue<Args extends Obj> = Args[ArgName<Args>]

export type VariantCursorOptions<Args extends Obj> = {
  templates: TestVariantsTemplates<Args>
  /** Tells whether two values of an arg are the same. Default: Object.is */
  equals?: null | Equals
  /** Whether the limit also limits each arg by itself, or a function that decides this for each arg */
  limitArgOnError?: null | boolean | LimitArgOnError
  /** Whether the limit allows the failed variant itself */
  includeErrorVariant?: null | boolean
}

/**
 * Stands at one of the variants of the templates, and moves to another one, like the cursor of a database among its rows.
 * The variants have the order of the mode `forward`. At first, the cursor stands at no variant
 */
export class VariantCursor<Args extends Obj> {
  /** The args of the variant. Without one, each is undefined. A move changes this object, so copy it to keep them */
  readonly args: Args
  readonly #options: VariantCursorOptions<Args>
  readonly #argNames: readonly ArgName<Args>[]
  /** The values that the template of each arg has given for the values of the args before it */
  readonly #argValues: (readonly ArgValue<Args>[])[] = []
  /** The indexes of the values of the args. In the middle of a move, only the first args have a value */
  readonly #indexes: number[] = []
  /** Whether the cursor stands at a variant. If the templates have no args, #indexes is empty at their one variant too */
  #isAtVariant = false
  /** The indexes of the failed variant that limits the moves */
  #limitIndexes: readonly number[] | null = null
  /** The index of the first arg whose value a new limit excludes, or -1 */
  #excludedArgIndex = -1

  constructor(options: VariantCursorOptions<Args>) {
    this.#options = options
    this.#argNames = Object.keys(options.templates) as ArgName<Args>[]
    this.args = {} as Args
    // A template function gets this object, and should see the same names at each call
    for (let i = 0, len = this.#argNames.length; i < len; i++) {
      this.args[this.#argNames[i]] = undefined as ArgValue<Args>
    }
  }

  /**
   * The index of the value of each arg among the values that its template gives. Without a variant, the list is empty.
   * Each move changes this list, so copy it to keep the indexes
   */
  get indexes(): readonly number[] {
    return this.#indexes
  }

  /**
   * Leaves only the variants before the failed one with these indexes. The cursor keeps its place, also if the limit
   * excludes the variant there
   */
  setLimit(indexes: readonly number[]): void {
    this.#limitIndexes = indexes
    this.#excludedArgIndex = this.#findExcludedArg()
  }

  /** Whether the cursor stands at a variant that the limit allows */
  isAllowed(): boolean {
    return (
      this.#isAtVariant &&
      this.#excludedArgIndex < 0 &&
      !this.#isExcludedAsFailed()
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
   * Moves to the variant with the given args. Returns false if the templates do not give these values, or if the limit
   * excludes the variant. The cursor then stands at no variant
   */
  moveTo(args: Args): boolean {
    return this.#moveWith(argIndex => {
      const value = args[this.#argNames[argIndex]]
      return findValueIndex(
        this.#argValues[argIndex],
        value,
        // A saved variant can lack an arg that was added to the templates later. The custom equals can throw for undefined,
        // because it expects values of the templates
        value === undefined ? null : this.#options.equals,
      )
    })
  }

  /** Like moveTo, but takes the indexes of the values. An arg that has fewer values gets its last one */
  moveToIndexes(indexes: readonly number[]): boolean {
    return this.#moveWith(argIndex =>
      Math.min(indexes[argIndex], this.#argValues[argIndex].length - 1),
    )
  }

  /** Moves to the variant whose values have the indexes that getIndex gives. Returns false like moveTo */
  #moveWith(getIndex: (argIndex: number) => number): boolean {
    const argsCount = this.#argNames.length
    this.#cut(0)
    for (let i = 0; i < argsCount; i++) {
      this.#calcNextArgValues()
      const index = getIndex(i)
      if (index < 0 || index > this.#getMaxIndex(i)) {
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
      const maxIndex = this.#getMaxIndex(this.#indexes.length)
      if (maxIndex < 0) {
        return false
      }
      this.#push(step > 0 ? 0 : maxIndex)
    }
    return !this.#isExcludedAsFailed()
  }

  /**
   * Gives the last arg that has a further value in this direction this value, and takes the values of the args after it
   * away. Returns false if there is no such arg, and then no arg has a value
   */
  #stepLastArg(step: 1 | -1): boolean {
    while (this.#indexes.length > 0) {
      const index = this.#pop() + step
      if (index >= 0 && index <= this.#getMaxIndex(this.#indexes.length)) {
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
      return !this.#isExcludedAsFailed()
    }
    this.#calcNextArgValues()
    const valuesCount = this.#getMaxIndex(argIndex) + 1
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

  /** Gets the values of the first arg without a value from its template */
  #calcNextArgValues(): void {
    const argIndex = this.#indexes.length
    const template = this.#options.templates[this.#argNames[argIndex]]
    this.#argValues[argIndex] =
      typeof template === 'function' ? template(this.args) : template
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
    // A template function should get only the values of the args before its own, not one of another variant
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

  /** The index of the last value of the arg that the limit allows after the values of the args before it, or -1 for none */
  #getMaxIndex(argIndex: number): number {
    const lastIndex = this.#argValues[argIndex].length - 1
    const limitIndexes = this.#limitIndexes
    if (limitIndexes == null || limitIndexes[argIndex] >= lastIndex) {
      return lastIndex
    }
    // After the same values as in the failed variant, a later value here would give a later variant. Values before it that
    // differ are always earlier ones, so after them the order of the variants excludes nothing
    const isLimited =
      this.#isSameAsFailed(limitIndexes, argIndex) ||
      this.#isArgLimited(argIndex, limitIndexes[argIndex])
    return isLimited ? limitIndexes[argIndex] : lastIndex
  }

  /** Whether limitArgOnError excludes the values of the arg after maxValueIndex, its index in the failed variant */
  #isArgLimited(argIndex: number, maxValueIndex: number): boolean {
    const { limitArgOnError } = this.#options
    return typeof limitArgOnError === 'function'
      ? limitArgOnError({
          name: this.#argNames[argIndex],
          values: this.#argValues[argIndex],
          maxValueIndex,
        })
      : !!limitArgOnError
  }

  /** Whether the first args have the same values as in the failed variant */
  #isSameAsFailed(limitIndexes: readonly number[], argsCount: number): boolean {
    for (let i = 0; i < argsCount; i++) {
      if (this.#indexes[i] !== limitIndexes[i]) {
        return false
      }
    }
    return true
  }

  /** Whether this is the failed variant itself, and only includeErrorVariant would allow it */
  #isExcludedAsFailed(): boolean {
    return (
      this.#limitIndexes != null &&
      !this.#options.includeErrorVariant &&
      this.#isSameAsFailed(this.#limitIndexes, this.#indexes.length)
    )
  }

  /** The index of the first arg whose value the limit excludes after the values of the args before it, or -1 */
  #findExcludedArg(): number {
    for (let i = 0, len = this.#indexes.length; i < len; i++) {
      if (this.#indexes[i] > this.#getMaxIndex(i)) {
        return i
      }
    }
    return -1
  }
}
