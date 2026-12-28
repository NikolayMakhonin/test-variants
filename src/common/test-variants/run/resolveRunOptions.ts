import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import {
  clockReal,
  type IClock,
  type Obj,
  type RequiredNonNullable,
} from '@flemist/simple-utils'
import { resolveLogOptions } from '../log/logOptions'
import type {
  FindBestErrorOptions,
  OnModeChangeCallback,
  ParallelOptions,
  TestVariantsLogOptions,
  TestVariantsRunOptions,
} from '../types'
import type {
  CreateSaveErrorVariantsStore,
  SaveErrorVariantsStore,
} from './types'

const PARALLEL_UNLIMITED = 2 ** 31

type ResolvedParallelOptions = {
  parallel: number
  sequentialOnError: boolean
}

function resolveParallelOptions(
  option: null | undefined | number | boolean | ParallelOptions,
): ResolvedParallelOptions {
  if (option != null && typeof option === 'object') {
    return {
      parallel: resolveParallelCount(option.count),
      sequentialOnError: option.sequentialOnError ?? false,
    }
  }
  return { parallel: resolveParallelCount(option), sequentialOnError: false }
}

function resolveParallelCount(
  count: null | undefined | number | boolean,
): number {
  if (typeof count !== 'number') {
    return count ? PARALLEL_UNLIMITED : 1
  }
  // Pool throws for a number of slots that is infinite or has a fraction
  return count >= 1 ? Math.min(Math.floor(count), PARALLEL_UNLIMITED) : 1
}

/** Resolved configuration for test variants run */
export type RunOptionsResolved<Args extends Obj> = {
  store: SaveErrorVariantsStore<Args> | null
  GC_Iterations: number
  GC_IterationsAsync: number
  GC_Interval: number
  logOptions: RequiredNonNullable<TestVariantsLogOptions>
  abortSignalExternal: IAbortSignalFast | null | undefined
  onModeChange: OnModeChangeCallback | null | undefined
  findBestError: FindBestErrorOptions | null | undefined
  dontThrowIfError: boolean | null | undefined
  clock: IClock
  clockInternal: IClock
  /** Maximum number of parallel threads */
  parallel: number
  /** Switch to sequential mode after first error in findBestError mode */
  sequentialOnError: boolean
}

/**
 * Resolve run options into normalized structure. Without createSaveErrorVariantsStore, the option saveErrorVariants does
 * nothing
 */
export function resolveRunOptions<Args extends Obj, SavedArgs = Args>(
  options: TestVariantsRunOptions<Args, SavedArgs> | null | undefined,
  createSaveErrorVariantsStore: CreateSaveErrorVariantsStore | null,
): RunOptionsResolved<Args> {
  const saveErrorVariantsOptions = options?.saveErrorVariants
  const store: SaveErrorVariantsStore<Args> | null =
    saveErrorVariantsOptions && createSaveErrorVariantsStore
      ? createSaveErrorVariantsStore(saveErrorVariantsOptions)
      : null

  const findBestError = options?.findBestError

  const { parallel, sequentialOnError } = resolveParallelOptions(
    options?.parallel,
  )

  return {
    store,
    GC_Iterations: options?.GC_Iterations ?? 1000000,
    GC_IterationsAsync: options?.GC_IterationsAsync ?? 10000,
    GC_Interval: options?.GC_Interval ?? 1000,
    logOptions: resolveLogOptions(options?.log),
    abortSignalExternal: options?.abortSignal,
    onModeChange: options?.onModeChange,
    findBestError,
    dontThrowIfError: findBestError?.dontThrowIfError,
    clock: options?.clock ?? clockReal,
    clockInternal: options?.clockInternal ?? clockReal,
    parallel,
    sequentialOnError,
  }
}
