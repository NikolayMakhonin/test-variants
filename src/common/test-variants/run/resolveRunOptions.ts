import { clockReal, type IClock, minMax, type Obj } from '@flemist/simple-utils'
import type {
  FindBestErrorOptions,
  ParallelOptions,
  SaveErrorVariantsOptions,
  TestVariantsRunOptionsBase,
} from '../types'

const YIELD_INTERVAL_DEFAULT = 1000

/** How a run tests the variants of its store */
type ReplayOptions = Pick<
  SaveErrorVariantsOptions<Obj>,
  'attemptsPerVariant' | 'useToFindBestError' | 'extendTemplates'
>

/**
 * The options of a run in the form that its parts need. An option that the user can give in several forms, such as true or
 * a number, has one form here. The options inside of parallel stand beside the others. The option log is missing, because
 * only RunLogger reads it
 */
export type RunOptionsResolved<Args extends Obj> = Omit<
  TestVariantsRunOptionsBase<Args>,
  | 'log'
  | 'saveErrorVariants'
  | 'parallel'
  | 'yieldInterval'
  | 'findBestError'
  | 'clock'
  | 'clockInternal'
> &
  ParallelOptionsResolved & {
    /** With null, the first error ends the run */
    findBestError: FindBestErrorOptions | null
    replayOptions: ReplayOptions
    /** With false or 0, the run never waits */
    yieldInterval: false | number
    clock: IClock
    clockInternal: IClock
  }

export function resolveRunOptions<Args extends Obj, SavedArgs>(
  options: TestVariantsRunOptionsBase<Args, SavedArgs>,
): RunOptionsResolved<Args> {
  const { findBestError, yieldInterval } = options
  return {
    ...options,
    ...resolveParallel(options.parallel),
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- The value false has to give null too
    findBestError: findBestError === true ? {} : findBestError || null,
    replayOptions: { ...options.saveErrorVariants },
    yieldInterval:
      yieldInterval == null || yieldInterval === true
        ? YIELD_INTERVAL_DEFAULT
        : yieldInterval,
    clock: options.clock ?? clockReal,
    clockInternal: options.clockInternal ?? clockReal,
  }
}

type ParallelOptionsResolved = {
  /** How many tests can run at the same time */
  parallel: number
  /** Whether only one test runs at a time after the first error */
  sequentialOnError: boolean
}

function resolveParallel(
  option: null | undefined | number | boolean | ParallelOptions,
): ParallelOptionsResolved {
  const { count, sequentialOnError }: ParallelOptions =
    typeof option === 'object' ? (option ?? {}) : { count: option }
  return {
    parallel: resolveParallelCount(count),
    sequentialOnError: !!sequentialOnError,
  }
}

/** Gives an integer from 1 up, because Pool throws for a fraction and for Infinity */
function resolveParallelCount(
  count: null | undefined | number | boolean,
): number {
  if (!count) {
    return 1
  }
  const countMax = count === true ? Infinity : Math.floor(count)
  return minMax(countMax, 1, Number.MAX_SAFE_INTEGER)
}
