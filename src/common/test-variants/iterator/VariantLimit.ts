import type { Obj } from '@flemist/simple-utils'
import type { Equals, LimitArgOnError } from '../types'
import { isSameValue } from './helpers/isSameValue'
import type { ArgName, FailedVariant } from './types'

export type VariantLimitOptions = {
  /** Tells whether two objects of an arg are the same, if they differ in their content */
  equals?: null | Equals
  /** Whether the limit also limits each arg by itself, or a function that decides this for each arg */
  limitArgOnError?: null | boolean | LimitArgOnError
  /** Whether the limit allows the failed variant itself */
  includeErrorVariant?: null | boolean
}

/**
 * The limit that a failed variant sets for the variants of the templates. It allows the variants before the failed one
 * in the order of the mode `forward`. With limitArgOnError, it also leaves out the values of each arg that come after its
 * failed value, where the arg has the same list as in the failed variant. Without a failed variant, it allows all
 */
export class VariantLimit<Args extends Obj> {
  /** The failed variant, or null. The limit keeps this object, so it should not change later */
  failedVariant: FailedVariant | null = null
  readonly #options: VariantLimitOptions
  readonly #argNames: readonly ArgName<Args>[]

  /** The second argument holds the names of the args in the order of the templates */
  constructor(
    options: VariantLimitOptions,
    argNames: readonly ArgName<Args>[],
  ) {
    this.#options = options
    this.#argNames = argNames
  }

  /**
   * Finds the index of the last one of `values` that the limit allows for an arg, or -1 if `values` is empty. `values`
   * are those that the template of the arg gives for the values of the args before it. The first items of `indexes` are
   * the indexes of these values of the args before, each of which the limit has allowed
   */
  calcMaxIndex(
    argIndex: number,
    values: readonly unknown[],
    indexes: readonly number[],
  ): number {
    const lastIndex = values.length - 1
    const { failedVariant } = this
    if (failedVariant == null) {
      return lastIndex
    }
    const failedIndex = failedVariant.indexes[argIndex]
    // If the args before have the same values as in the failed variant, a value after the failed one would give a variant
    // after the failed one. Otherwise one of them has an earlier value, so each of `values` gives a variant before the
    // failed one, and only limitArgOnError can exclude some of them
    const isLimited =
      failedIndex < lastIndex &&
      (isSameAsFailed(indexes, failedVariant.indexes, argIndex) ||
        this.#isArgLimited(failedVariant, argIndex, values))
    return isLimited ? failedIndex : lastIndex
  }

  /**
   * Whether a variant with these indexes of its values is the failed one itself, and only includeErrorVariant would
   * allow it
   */
  isExcludedAsFailed(indexes: readonly number[]): boolean {
    const { failedVariant } = this
    return (
      failedVariant != null &&
      !this.#options.includeErrorVariant &&
      isSameAsFailed(indexes, failedVariant.indexes, indexes.length)
    )
  }

  /**
   * Whether limitArgOnError excludes those of `values` after the failed one. It does so only if `values` are the same
   * list as in the failed variant, as an array of the templates always is. A template function can give any other list,
   * and then nothing tells which of its values come later than the failed one
   */
  #isArgLimited(
    failedVariant: FailedVariant,
    argIndex: number,
    values: readonly unknown[],
  ): boolean {
    const { limitArgOnError } = this.#options
    if (
      !limitArgOnError ||
      !this.#isSameList(values, failedVariant.argValues[argIndex])
    ) {
      return false
    }
    return (
      typeof limitArgOnError !== 'function' ||
      limitArgOnError({
        name: this.#argNames[argIndex],
        values,
        maxValueIndex: failedVariant.indexes[argIndex],
      })
    )
  }

  /** Whether both lists hold the same values in the same order */
  #isSameList(a: readonly unknown[], b: readonly unknown[]): boolean {
    if (a === b) {
      return true
    }
    if (a.length !== b.length) {
      return false
    }
    const { equals } = this.#options
    for (let i = 0, len = a.length; i < len; i++) {
      if (!isSameValue(a[i], b[i], equals)) {
        return false
      }
    }
    return true
  }
}

/** Whether the first argsCount args have the same values in a variant with these indexes as in the failed variant */
function isSameAsFailed(
  indexes: readonly number[],
  failedIndexes: readonly number[],
  argsCount: number,
): boolean {
  for (let i = 0; i < argsCount; i++) {
    if (indexes[i] !== failedIndexes[i]) {
      return false
    }
  }
  return true
}
