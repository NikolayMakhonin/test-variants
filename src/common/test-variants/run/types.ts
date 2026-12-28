import type {
  IClock,
  Obj,
  PromiseOrValue,
  RequiredNonNullable,
} from '@flemist/simple-utils'
import type { VariantsIterator } from '../iterator/types'
import type {
  ArgsWithSeed,
  OnErrorCallback,
  OnTestEndCallback,
  OnTestStartCallback,
  SaveErrorVariantsOptions,
  TestIterations,
  TestVariantsLogOptions,
  TestVariantsTestOptions,
} from '../types'
import type { RunState } from './createRunState'

/**
 * Test run function (internal - wraps user's test with error handling).
 * Returns nothing when the test failed after the abort of the run, because the abort interrupted it.
 */
export type TestVariantsTestRun<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  tests: number,
  options: TestVariantsTestOptions,
) => PromiseOrValue<void | TestIterations>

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
  /** Mutable run state for tracking test count during replay */
  state: RunState
  /** Resolved logging options */
  logOptions: RequiredNonNullable<TestVariantsLogOptions>
  /** Resolved option clockInternal of the run */
  clockInternal: IClock
}

/** Creates the store for the option saveErrorVariants of a run */
export type CreateSaveErrorVariantsStore = <Args extends Obj, SavedArgs = Args>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
) => SaveErrorVariantsStore<Args>

export type TestVariantsCreateTestRunOptions<Args extends Obj> = {
  onStart?: null | OnTestStartCallback<Args>
  onEnd?: null | OnTestEndCallback<Args>
  onError?: null | OnErrorCallback<Args>
  /** Resolved logging options */
  log: RequiredNonNullable<TestVariantsLogOptions>
  /** Pause debugger on error */
  pauseDebuggerOnError?: null | boolean
  /** Throws TimeoutError if single test run exceeds this timeout */
  timeout?: null | number | ((args: Args) => number | null | undefined)
  /** Mutable run state for tracking statistics across all test calls */
  state: RunState
  /** Resolved option clockInternal of the run */
  clockInternal: IClock
}
