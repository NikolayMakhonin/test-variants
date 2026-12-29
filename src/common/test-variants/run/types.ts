import type { Obj } from '@flemist/simple-utils'
import type { ArgsWithSeed, SaveErrorVariantsOptions } from '../types'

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
export type CreateSaveErrorVariantsStore<Args extends Obj> = <SavedArgs>(
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  /** When the run has begun */
  sessionDate: Date,
) => SaveErrorVariantsStore<Args>
