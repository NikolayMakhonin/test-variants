import type { IClock, Obj, PromiseOrValue } from '@flemist/simple-utils'
import type {
  ArgsWithSeed,
  SaveErrorVariantsOptions,
  TestIterations,
  TestVariantsTestOptions,
} from '../types'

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

/** Keeps the variants of errors from one run to the next ones */
export type SaveErrorVariantsStore<Args extends Obj> = {
  /**
   * Saves the variant in place of the one that the run has saved before. A call can come before the last one has ended. Then
   * the variant of the later call stays
   */
  save: (args: ArgsWithSeed<Args>) => Promise<void>
  /** Loads the variants that all runs have saved, the newest one first */
  load: () => Promise<readonly SavedVariant<Args>[]>
}

export type SavedVariant<Args extends Obj> = {
  args: ArgsWithSeed<Args>
  /** Where the store has the variant, such as the path of its file */
  location: string
}

/** Creates the store for the option saveErrorVariants of a run */
export type CreateSaveErrorVariantsStore = <Args extends Obj, SavedArgs = Args>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  /** Resolved option clockInternal of the run */
  clockInternal: IClock,
) => SaveErrorVariantsStore<Args>
