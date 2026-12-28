import type { IClock, Obj, PromiseOrValue } from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/VariantsIterator'
import type { RunLogger } from '../log/RunLogger'
import type {
  ArgsWithSeed,
  SaveErrorVariantsOptions,
  TestIterations,
  TestVariantsTestOptions,
} from '../types'
import type { RunState } from './createRunState'
import type { YieldToEventLoop } from './createYieldToEventLoop'

/**
 * Runs one test with its callbacks, and gives its iterations. Throws the error of a failed test after its report. If the
 * test has failed after an abort of the run, which has interrupted it, the result is null
 */
export type TestVariantsTestRun<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  /** How many tests have started before this one */
  tests: number,
  options: TestVariantsTestOptions,
) => PromiseOrValue<TestIterations | null>

/** Store for saving and loading error-causing parameter combinations */
export interface SaveErrorVariantsStore<Args extends Obj> {
  /**
   * Save error-causing args to storage.
   * Handles concurrency protection internally.
   */
  save(args: ArgsWithSeed<Args>): Promise<void>
  /**
   * Replay saved error variants before normal iteration.
   * If error occurs during replay:
   * - In findBestError mode (useToFindBestError + findBestErrorEnabled): adds limit and continues
   * - Otherwise: throws the error
   */
  replay(options: SaveErrorVariantsStoreReplayOptions<Args>): Promise<void>
}

/** Options for SaveErrorVariantsStore.replay method */
export type SaveErrorVariantsStoreReplayOptions<Args extends Obj> = {
  /** Test run function */
  testRun: TestVariantsTestRun<Args>
  /** Iterator to add limits to */
  variantsIterator: VariantsIterator<Args>
  /** Options passed to test function */
  testOptions: TestVariantsTestOptions
  /** Whether findBestError is enabled */
  findBestErrorEnabled?: null | boolean
  /** The state of the run, in which the replay counts its tests */
  state: RunState
  runLogger: RunLogger
  yieldToEventLoop: YieldToEventLoop
}

/** Creates the store for the option saveErrorVariants of a run */
export type CreateSaveErrorVariantsStore = <Args extends Obj, SavedArgs = Args>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  /** Resolved option clockInternal of the run */
  clockInternal: IClock,
) => SaveErrorVariantsStore<Args>
