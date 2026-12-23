import type {
  Obj,
  PromiseOrValue,
  RequiredNonNullable,
} from '@flemist/simple-utils'
import type { ITimeController } from '@flemist/time-controller'
import type {
  TestVariantsTemplatesExt,
  VariantsIterator,
} from '../iterator/types'
import type {
  ArgsWithSeed,
  OnErrorCallback,
  OnTestEndCallback,
  OnTestStartCallback,
  SaveErrorVariantsOptions,
  TestVariantsState,
  TestVariantsLogOptions,
  TestVariantsResult,
  TestVariantsRunOptions,
} from '../types'
import type { RunState } from './createRunState'

/** Result of test run (internal format with separate sync/async counts) */
export type TestFuncResult = {
  iterationsAsync: number
  iterationsSync: number
}

/**
 * Test run function (internal - wraps user's test with error handling).
 * Returns nothing when the test failed after the abort of the run, because the abort interrupted it.
 */
export type TestVariantsTestRun<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  tests: number,
  options: TestVariantsState,
) => PromiseOrValue<void | TestFuncResult>

/** Result of user's test function (number treated as iterationsSync) */
export type TestVariantsTestResult = number | void | TestFuncResult

/** User's test function */
export type TestVariantsTest<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  options: TestVariantsState,
) => PromiseOrValue<TestVariantsTestResult>

/**
 * Store for saving and loading error-causing parameter combinations.
 * Node.js implementation uses file system. Browser returns null (not supported).
 */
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
  testOptions: TestVariantsState
  /** Whether findBestError is enabled */
  findBestErrorEnabled?: null | boolean
  /** Mutable run state for tracking test count during replay */
  state: RunState
  /** Resolved logging options */
  logOptions: RequiredNonNullable<TestVariantsLogOptions>
  /** Time controller for internal library timing */
  timeControllerInternal: ITimeController
}

/** Factory function for creating SaveErrorVariantsStore */
export type CreateSaveErrorVariantsStore<Args extends Obj, SavedArgs = Args> = (
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
) => SaveErrorVariantsStore<Args> | null

/** Internal run options with injected dependencies */
export type TestVariantsRunOptionsInternal<
  Args extends Obj = Obj,
  SavedArgs = Args,
> = TestVariantsRunOptions<Args, SavedArgs> & {
  createSaveErrorVariantsStore?: null | CreateSaveErrorVariantsStore<
    Args,
    SavedArgs
  >
}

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
  /** Time controller for internal library timing */
  timeControllerInternal: ITimeController
}

export type TestVariantsCall<Args extends Obj> = <SavedArgs = Args>(
  options?: null | TestVariantsRunOptionsInternal<Args, SavedArgs>,
) => PromiseOrValue<TestVariantsResult<Args>>

export type TestVariantsSetArgs<Args extends Obj> = <ArgsExtra extends Obj>(
  args: TestVariantsTemplatesExt<Omit<Args, 'seed'>, ArgsExtra>,
) => TestVariantsCall<Args>
