import type { Obj } from '@flemist/simple-utils'
import type {
  ArgName,
  TestVariantsTemplatesWithExtra,
  VariantNavigationState,
} from '../types'
import { findValueIndex } from 'src/common/test-variants/iterator/helpers/findValueIndex'
import type { LimitArgOnError } from 'src/common'
import type { Equals } from 'src/common/test-variants/types'

/** Create initial variant navigation state for given templates */
export function createVariantNavigationState<
  Args extends Obj,
  Extra extends Obj,
>(
  templates: TestVariantsTemplatesWithExtra<Args, Extra>,
  equals: null | Equals,
  limitArgOnError: null | boolean | LimitArgOnError,
  includeErrorVariant: null | boolean,
): VariantNavigationState<Args> {
  const argsNames = Object.keys(templates.templates) as ArgName<Args>[]
  const args: Args = {} as Args
  const indexes: number[] = []
  const argValues: (readonly any[])[] = []
  const argLimits: (number | null)[] = []
  const argsCount = argsNames.length
  for (let argIndex = 0; argIndex < argsCount; argIndex++) {
    const argName = argsNames[argIndex]
    args[argName] = void 0 as any
    indexes.push(-1)
    argValues.push(void 0 as any)
    argLimits.push(null)
  }
  return {
    args,
    argsNames,
    indexes,
    argValues,
    argLimits,
    attempts: 0,
    templates,
    limitArgOnError,
    equals,
    includeErrorVariant: includeErrorVariant ?? false,
  }
}

/** Calculate template values for given arg name */
export function calcArgValues<Args extends Obj>(
  state: VariantNavigationState<Args>,
  argName: ArgName<Args>,
): readonly any[] {
  const template = state.templates.templates[argName]
  const extra = state.templates.extra[argName]
  let values: readonly any[]
  if (typeof template === 'function') {
    values = template(state.args)
  } else {
    values = template
  }

  if (extra == null) {
    return values
  }

  // This reduces performance on the hot path,
  // but no better solution comes to mind.
  // This situation only occurs when user modifies template between test runs,
  // and saved error falls outside the new template bounds.
  let valuesWithExtra: any[] | null = null
  const extraCount = extra.length
  for (let extraIndex = 0; extraIndex < extraCount; extraIndex++) {
    const extraValue = extra[extraIndex]
    if (findValueIndex(values, extraValue, state.equals) < 0) {
      if (valuesWithExtra == null) {
        valuesWithExtra = [...values, extraValue]
      } else {
        valuesWithExtra.push(extraValue)
      }
    }
  }

  return valuesWithExtra ?? values
}

/** Get max possible arg value index, considering limits */
export function getArgValueMaxIndex(
  state: VariantNavigationState<any>,
  argIndex: number,
  belowMax: boolean,
): number {
  const valuesCount = state.argValues[argIndex].length
  if (valuesCount === 0) {
    // Otherwise limitArgOnError called unnecessarily with empty values
    return -1
  }
  const argLimit = state.argLimits[argIndex]
  if (argLimit == null) {
    return valuesCount - 1
  }
  let limitArgOnError = state.limitArgOnError
  if (typeof limitArgOnError === 'function') {
    const argName = state.argsNames[argIndex]
    limitArgOnError = limitArgOnError({
      name: argName,
      values: state.argValues[argIndex],
      maxValueIndex: argLimit,
    })
  }
  if (!belowMax || limitArgOnError) {
    return Math.min(argLimit, valuesCount - 1)
  }
  return valuesCount - 1
}

/** Check if variant navigation is at limit or beyond (lexicographic comparison) */
function isVariantNavigationAtLimit<Args extends Obj>(
  state: VariantNavigationState<Args>,
): boolean {
  const argsCount = state.indexes.length
  for (let argIndex = 0; argIndex < argsCount; argIndex++) {
    const argLimit = state.argLimits[argIndex]
    if (argLimit == null) {
      return false
    }
    const index = state.indexes[argIndex]
    if (index > argLimit) {
      // Beyond limit in this arg - lexicographically beyond
      return true
    }
    if (index < argLimit) {
      // Below limit in this arg - lexicographically below
      return false
    }
    // index === argLimit - continue to next arg
  }
  // All args exactly at their limits
  return !state.includeErrorVariant
}

/** Check if the limits let the current variant run: the order of the variants, and limitArgOnError for each arg */
export function isVariantWithinLimits<Args extends Obj>(
  state: VariantNavigationState<Args>,
): boolean {
  if (isVariantNavigationAtLimit(state)) {
    return false
  }
  const argsCount = state.indexes.length
  for (let argIndex = 0; argIndex < argsCount; argIndex++) {
    if (state.indexes[argIndex] > getArgValueMaxIndex(state, argIndex, true)) {
      return false
    }
  }
  return true
}

/** Reset variant navigation to initial state; variant position will be undefined */
export function resetVariantNavigation<Args extends Obj>(
  state: VariantNavigationState<Args>,
): void {
  const argsCount = state.indexes.length
  for (let argIndex = 0; argIndex < argsCount; argIndex++) {
    state.indexes[argIndex] = -1
    state.argValues[argIndex] = void 0 as any
    // high performance alternative to delete property
    state.args[state.argsNames[argIndex]] = void 0 as any
  }
  // The next test needs a new variant also when the last one has attempts left
  state.attempts = 0
}

/**
 * Clears the args from the given index on, before their values are calculated anew.
 * A template function should get only the args that are assigned before its own, not those of another variant
 */
function clearArgs<Args extends Obj>(
  state: VariantNavigationState<Args>,
  argIndexFrom: number,
): void {
  const argsCount = state.argsNames.length
  for (let argIndex = argIndexFrom; argIndex < argsCount; argIndex++) {
    // high performance alternative to delete property
    state.args[state.argsNames[argIndex]] = void 0 as any
  }
}

/** Advance to next variant in cartesian product; returns true if successful */
export function advanceVariantNavigation<Args extends Obj>(
  state: VariantNavigationState<Args>,
): boolean {
  let isInitial = false
  let initComplete = true
  // First initialize argValues to first values if not yet done
  const argsCount = state.indexes.length
  // Arguments after belowMaxIndex can use full range since we're lexicographically below the limit.
  let belowMaxIndex = argsCount
  let resetSubsequent = false
  let argIndex = 0
  for (; argIndex < argsCount; argIndex++) {
    // Recalculate argValues if null or if previous args changed (resetSubsequent)
    const argValuesIsNull = state.argValues[argIndex] == null
    if (argValuesIsNull || resetSubsequent) {
      if (argValuesIsNull) {
        isInitial = true
      }
      state.argValues[argIndex] = calcArgValues(
        state,
        state.argsNames[argIndex],
      )
    }

    const maxIndex = getArgValueMaxIndex(
      state,
      argIndex,
      argIndex > belowMaxIndex,
    )
    if (maxIndex < 0) {
      // No valid values for this arg with current combination of previous args.
      // Mark init as incomplete and let the increment section backtrack.
      initComplete = false
      state.indexes[argIndex] = -1
      break
    }

    if (argValuesIsNull) {
      state.indexes[argIndex] = 0
      state.args[state.argsNames[argIndex]] = state.argValues[argIndex][0]
    }

    if (resetSubsequent || state.indexes[argIndex] > maxIndex) {
      state.indexes[argIndex] = maxIndex
      state.args[state.argsNames[argIndex]] =
        state.argValues[argIndex][maxIndex]
      clearArgs(state, argIndex + 1)
      resetSubsequent = true
    }
    if (belowMaxIndex === argsCount && state.indexes[argIndex] < maxIndex) {
      belowMaxIndex = argIndex
    }
  }
  if (isVariantNavigationAtLimit(state)) {
    resetVariantNavigation(state)
    return false
  }
  if (isInitial && initComplete) {
    return true
  }

  argIndex--
  for (; argIndex >= 0; argIndex--) {
    // Skip args that weren't initialized (occurs when init failed partway through)
    if (state.argValues[argIndex] == null) {
      continue
    }
    let belowMax = argIndex > belowMaxIndex
    const maxIndex = getArgValueMaxIndex(state, argIndex, belowMax)

    const valueIndex = state.indexes[argIndex] + 1

    if (valueIndex <= maxIndex) {
      state.indexes[argIndex] = valueIndex
      state.args[state.argsNames[argIndex]] =
        state.argValues[argIndex][valueIndex]

      if (valueIndex < maxIndex) {
        belowMax = true
      }

      clearArgs(state, argIndex + 1)

      for (argIndex++; argIndex < argsCount; argIndex++) {
        state.argValues[argIndex] = calcArgValues(
          state,
          state.argsNames[argIndex],
        )
        const maxIndex = getArgValueMaxIndex(state, argIndex, belowMax)
        if (maxIndex < 0) {
          break
        }
        state.indexes[argIndex] = 0
        state.args[state.argsNames[argIndex]] = state.argValues[argIndex][0]
        if (maxIndex > 0) {
          belowMax = true
        }
      }
      if (argIndex >= argsCount) {
        if (isVariantNavigationAtLimit(state)) {
          resetVariantNavigation(state)
          return false
        }
        return true
      }
    }
  }

  resetVariantNavigation(state)
  return false
}

/** Retreat to previous variant (decrement with borrow); returns true if successful */
export function retreatVariantNavigation<Args extends Obj>(
  state: VariantNavigationState<Args>,
): boolean {
  if (isVariantNavigationAtLimit(state)) {
    // When limit becomes smaller than current position while moving backward,
    // start from the last valid variant instead of returning false.
    // Achieved by resetting navigation state then retreating backward.
    resetVariantNavigation(state)
  }

  let isInitial = false
  let initComplete = true
  const argsCount = state.indexes.length
  // Arguments after belowMaxIndex can use full range since we're lexicographically below the limit.
  let belowMaxIndex = argsCount
  let resetSubsequent = false
  let argIndex = 0
  // First initialize argValues to last values if not yet done
  for (; argIndex < argsCount; argIndex++) {
    // Recalculate argValues if null or if previous args changed (resetSubsequent)
    const argValuesIsNull = state.argValues[argIndex] == null
    if (argValuesIsNull || resetSubsequent) {
      if (argValuesIsNull) {
        isInitial = true
      }
      state.argValues[argIndex] = calcArgValues(
        state,
        state.argsNames[argIndex],
      )
    }

    const maxIndex = getArgValueMaxIndex(
      state,
      argIndex,
      argIndex > belowMaxIndex,
    )
    if (maxIndex < 0) {
      // No valid values for this arg with current combination of previous args.
      // Mark init as incomplete and let the decrement section backtrack.
      initComplete = false
      state.indexes[argIndex] = -1
      break
    }

    if (argValuesIsNull) {
      state.indexes[argIndex] = maxIndex
      state.args[state.argsNames[argIndex]] =
        state.argValues[argIndex][maxIndex]
    }

    if (resetSubsequent || state.indexes[argIndex] > maxIndex) {
      state.indexes[argIndex] = maxIndex
      state.args[state.argsNames[argIndex]] =
        state.argValues[argIndex][maxIndex]
      clearArgs(state, argIndex + 1)
      resetSubsequent = true
    }
    if (belowMaxIndex === argsCount && state.indexes[argIndex] < maxIndex) {
      belowMaxIndex = argIndex
    }
  }
  // Return early if init loop produced valid position through initialization or clamping
  if (
    (isInitial || resetSubsequent) &&
    initComplete &&
    !isVariantNavigationAtLimit(state)
  ) {
    return true
  }

  argIndex--
  for (; argIndex >= 0; argIndex--) {
    // Skip args that weren't initialized (occurs when init failed partway through)
    if (state.argValues[argIndex] == null) {
      continue
    }
    let belowMax = argIndex > belowMaxIndex
    const maxIndex = getArgValueMaxIndex(state, argIndex, belowMax)

    let valueIndex = state.indexes[argIndex] - 1

    if (valueIndex > maxIndex) {
      valueIndex = maxIndex
    }

    if (valueIndex >= 0) {
      state.indexes[argIndex] = valueIndex
      state.args[state.argsNames[argIndex]] =
        state.argValues[argIndex][valueIndex]

      if (valueIndex < maxIndex) {
        belowMax = true
      }

      clearArgs(state, argIndex + 1)

      for (argIndex++; argIndex < argsCount; argIndex++) {
        state.argValues[argIndex] = calcArgValues(
          state,
          state.argsNames[argIndex],
        )
        const maxIndex = getArgValueMaxIndex(state, argIndex, belowMax)
        if (maxIndex < 0) {
          break
        }
        state.indexes[argIndex] = maxIndex
        state.args[state.argsNames[argIndex]] =
          state.argValues[argIndex][maxIndex]
        if (maxIndex > 0) {
          belowMax = true
        }
      }
      if (argIndex >= argsCount) {
        return true
      }
    }
  }

  resetVariantNavigation(state)
  return false
}

/**
 * Compute indexes for all args
 * @return null if any arg value not found or out of limits
 */
export function calcArgsIndexes<Args extends Obj>(
  state: VariantNavigationState<Args>,
  targetArgs: Args,
): number[] | null {
  resetVariantNavigation(state)

  const argsNames = state.argsNames
  const argsCount = argsNames.length
  let belowMax = false

  for (let argIndex = 0; argIndex < argsCount; argIndex++) {
    const argName = argsNames[argIndex]
    const argValue = targetArgs[argName]

    state.argValues[argIndex] = calcArgValues(state, argName)

    const maxIndex = getArgValueMaxIndex(state, argIndex, belowMax)
    if (maxIndex < 0) {
      return null
    }

    const valueIndex = findValueIndex(
      state.argValues[argIndex],
      argValue,
      // A saved variant can lack an arg that was added to the templates later.
      // The custom equals can throw for undefined, because it expects values of the templates
      argValue === void 0 ? null : state.equals,
    )
    if (valueIndex < 0) {
      return null
    }
    if (valueIndex > maxIndex) {
      return null
    }

    state.indexes[argIndex] = valueIndex
    state.args[state.argsNames[argIndex]] =
      state.argValues[argIndex][valueIndex]
    if (state.indexes[argIndex] < maxIndex) {
      belowMax = true
    }
  }

  if (isVariantNavigationAtLimit(state)) {
    return null
  }

  return state.indexes.slice()
}

/** Random pick within limits; returns false only when no variant exists within them */
export function randomVariantNavigation<Args extends Obj>(
  state: VariantNavigationState<Args>,
): boolean {
  const argsCount = state.indexes.length
  if (argsCount === 0) {
    return false
  }
  clearArgs(state, 0)
  let belowMax = false
  for (let argIndex = 0; argIndex < argsCount; argIndex++) {
    // Always recalculate argValues since random picks different previous arg values each time
    state.argValues[argIndex] = calcArgValues(state, state.argsNames[argIndex])
    const maxIndex = getArgValueMaxIndex(state, argIndex, belowMax)
    if (maxIndex < 0) {
      // The template has no values for the picked previous args, so the nearest variant after or before them is taken.
      // A search that finds none resets the state. The other search then starts from the opposite end,
      // so the first variant that it finds is the nearest one too
      if (Math.random() < 0.5) {
        return (
          advanceVariantNavigation(state) || retreatVariantNavigation(state)
        )
      }
      return retreatVariantNavigation(state) || advanceVariantNavigation(state)
    }
    state.indexes[argIndex] = Math.floor(Math.random() * (maxIndex + 1))
    state.args[state.argsNames[argIndex]] =
      state.argValues[argIndex][state.indexes[argIndex]]
    if (state.indexes[argIndex] < maxIndex) {
      belowMax = true
    }
  }

  if (isVariantNavigationAtLimit(state)) {
    return retreatVariantNavigation(state)
  }

  return true
}
