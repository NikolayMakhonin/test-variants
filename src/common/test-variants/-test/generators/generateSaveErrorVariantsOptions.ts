import type { Random } from '@flemist/simple-utils'
import type { SaveErrorVariantsOptions } from '../../types'
import type { StressTestArgs, TestArgs } from '../types'
import { generateBoolean, generateCount, generateOptional } from './primitives'

type GenerateSaveErrorVariantsOptions = Pick<
  StressTestArgs,
  | 'withSavedVariants'
  | 'savedAttemptsMax'
  | 'useToFindBestError'
  | 'extendTemplates'
>

/** Generates the option saveErrorVariants, or null for a run without saved variants */
export function generateSaveErrorVariantsOptions(
  rnd: Random,
  options: GenerateSaveErrorVariantsOptions,
): null | SaveErrorVariantsOptions<TestArgs> {
  if (!generateBoolean(rnd, options.withSavedVariants)) {
    return null
  }
  return {
    // The store of the randomized test has no folder, because it keeps the variants in memory
    dir: '',
    attemptsPerVariant: generateOptional(
      rnd,
      generateCount(rnd, options.savedAttemptsMax),
      1,
    ),
    useToFindBestError: generateOptional(
      rnd,
      generateBoolean(rnd, options.useToFindBestError),
      false,
    ),
    extendTemplates: generateOptional(
      rnd,
      generateBoolean(rnd, options.extendTemplates),
      false,
    ),
  }
}
