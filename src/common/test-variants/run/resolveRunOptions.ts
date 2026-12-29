import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import { clockReal, type IClock, type Obj } from '@flemist/simple-utils'
import { type LogOptionsResolved, resolveLogOptions } from '../log/logOptions'
import type {
  FindBestErrorOptions,
  OnModeChangeCallback,
  ParallelOptions,
  SaveErrorVariantsOptions,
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

/** How a run tests the variants of its store */
type ReplayOptions = Pick<
  SaveErrorVariantsOptions<Obj>,
  'attemptsPerVariant' | 'useToFindBestError' | 'extendTemplates'
>

/** Resolved configuration for test variants run */
export type RunOptionsResolved<Args extends Obj> = {
  store: SaveErrorVariantsStore<Args> | null
  replayOptions: ReplayOptions
  yieldInterval: false | number
  logOptions: LogOptionsResolved
  abortSignalExternal: IAbortSignalFast | null | undefined
  onModeChange: OnModeChangeCallback | null | undefined
  findBestError: FindBestErrorOptions | null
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
  options: TestVariantsRunOptions<Args, SavedArgs>,
  createSaveErrorVariantsStore: CreateSaveErrorVariantsStore<Args> | null,
): RunOptionsResolved<Args> {
  const clockInternal = options.clockInternal ?? clockReal
  const saveErrorVariantsOptions = options.saveErrorVariants
  const store: SaveErrorVariantsStore<Args> | null =
    saveErrorVariantsOptions && createSaveErrorVariantsStore
      ? createSaveErrorVariantsStore(saveErrorVariantsOptions, clockInternal)
      : null

  const findBestError =
    options.findBestError === true ? {} : options.findBestError || null

  const { parallel, sequentialOnError } = resolveParallelOptions(
    options.parallel,
  )

  return {
    store,
    replayOptions: saveErrorVariantsOptions || {},
    yieldInterval:
      options.yieldInterval == null || options.yieldInterval === true
        ? 1000
        : options.yieldInterval,
    logOptions: resolveLogOptions(options.log),
    abortSignalExternal: options.abortSignal,
    onModeChange: options.onModeChange,
    findBestError,
    dontThrowIfError: findBestError?.dontThrowIfError,
    clock: options.clock ?? clockReal,
    clockInternal,
    parallel,
    sequentialOnError,
  }
}
