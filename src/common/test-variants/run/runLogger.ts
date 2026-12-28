import { formatMemory, formatModeConfig, formatTestStats } from '../log/format'
import { getMemoryUsage } from '../log/getMemoryUsage'
import type { LogOptionsResolved } from '../log/logOptions'
import type { RunContext } from './RunContext'

export function logStart(logOptions: LogOptionsResolved): void {
  if (!logOptions.start) {
    return
  }

  const memory = formatMemory(getMemoryUsage())
  logOptions.func('start', `[test-variants] start${memory}`)
}

export function logCompleted(runContext: RunContext<any>): void {
  const { options, state } = runContext
  const { logOptions, clockInternal } = options

  if (!logOptions.completed) {
    return
  }

  const stats = formatTestStats(
    state.tests,
    clockInternal.time.value() - state.timeStart,
    state.maxTestDuration,
    state.iterationsAsync,
  )
  const memory = formatMemory(getMemoryUsage(), state.startMemory)
  logOptions.func('completed', `[test-variants] end, ${stats}${memory}`)
}

/** Log pending mode change and clear it */
export function logModeChange(runContext: RunContext<any>): void {
  const { options, state } = runContext
  const { logOptions } = options
  const event = state.pendingModeChange

  if (!logOptions.modeChange || event == null) {
    return
  }

  logOptions.func(
    'modeChange',
    `[test-variants] ${formatModeConfig(event.mode, event.modeIndex)}`,
  )
  state.pendingModeChange = null
}

/**
 * Estimates total cycle time based on current progress.
 * Uses previous cycle data when available for more accurate estimation.
 */
function estimateCycleTime(
  elapsedTime: number,
  completedVariants: number,
  totalVariants: number,
  prevCycleDuration: number | null,
  prevCycleVariants: number | null,
): number {
  if (completedVariants <= 0) {
    return 0
  }

  // Use previous cycle data when current progress is within previous cycle bounds
  const hasPrevCycleData =
    prevCycleDuration != null && prevCycleVariants != null
  const isWithinPrevBounds =
    hasPrevCycleData &&
    completedVariants < prevCycleVariants &&
    elapsedTime < prevCycleDuration
  if (isWithinPrevBounds) {
    const remainingVariants = prevCycleVariants - completedVariants
    const remainingTime = prevCycleDuration - elapsedTime
    const timePerVariant = remainingTime / remainingVariants
    return elapsedTime + (totalVariants - completedVariants) * timePerVariant
  }

  // Linear extrapolation from current progress
  return (elapsedTime * totalVariants) / completedVariants
}

// function formatVariantProgress(runContext: RunContext<any>): string {
//   const { options, variantsIterator, state } = runContext
//   const { findBestError, clockInternal } = options
//   const elapsedTime = clockInternal.time.value() - state.cycleStartTime
//   const elapsedStr = formatDuration(elapsedTime)
//
//   if (!findBestError) {
//     return `variant: ${variantsIterator.index} (${elapsedStr})`
//   }
//
//   const prefix = `cycle: ${variantsIterator.cycleIndex}, variant: ${variantsIterator.index}`
//   const totalVariants =
//     variantsIterator.index >= 0 && state.prevCycleVariantsCount != null
//       ? Math.min(variantsIterator.index + 1, state.prevCycleVariantsCount)
//       : variantsIterator.index + 1
//
//   if (totalVariants == null) {
//     return `${prefix} (${elapsedStr})`
//   }
//
//   const estimatedTime = estimateCycleTime(
//     elapsedTime,
//     variantsIterator.index,
//     totalVariants,
//     state.prevCycleDuration,
//     state.prevCycleVariantsCount,
//   )
//
//   return `${prefix}/${totalVariants} (${elapsedStr}/${formatDuration(estimatedTime)})`
// }

/** Returns true if logging was performed */
export function logProgress(runContext: RunContext<any>): boolean {
  const { options, state } = runContext
  const { logOptions, clockInternal } = options

  if (!logOptions.progress) {
    return false
  }

  const time = clockInternal.time.value()
  if (time - state.timePrevLog < logOptions.progress) {
    return false
  }

  // Log pending mode change together with progress
  logModeChange(runContext)

  // let msg = `[test-variants] ${formatVariantProgress(runContext)}`
  const stats = formatTestStats(
    state.tests,
    time - state.timeStart,
    state.maxTestDuration,
    state.iterationsAsync,
  )
  const memory = getMemoryUsage()
  logOptions.func(
    'progress',
    `[test-variants] ${stats}${formatMemory(memory, state.prevLogMemory)}`,
  )
  // A reading of the memory can fail. The next message then shows the change since the last reading that did not
  state.prevLogMemory = memory ?? state.prevLogMemory
  state.timePrevLog = time

  return true
}
