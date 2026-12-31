import type { TestCase } from '../generators/generateTestCase'
import type { TestArgs } from '../types'
import { changeSavedArgs } from './changeSavedArgs'
import { findSavedVariantIndex } from './findSavedVariantIndex'
import { isSameValue } from './isSameValue'

/**
 * Gives the keys of the args of a failed test whose values a later run would not find again, because the store gives it
 * savedArgs for them. For each arg, it looks for the variant that such a run would test if only this arg came from the store.
 * A run takes the seed as the store gives it, so this has to be the same one
 */
export function getArgKeysNotFoundAgain(
  { variants, runOptions }: Pick<TestCase, 'variants' | 'runOptions'>,
  variantIndex: number,
  args: TestArgs,
  savedArgs: TestArgs,
): string[] {
  const { equals, saveErrorVariants } = runOptions
  const isExtended = saveErrorVariants && saveErrorVariants.extendTemplates
  const variantArgs = variants[variantIndex].args

  function isSame(argKey: string): boolean {
    return isSameValue(args[argKey], savedArgs[argKey], equals)
  }

  function isFound(argKey: string): boolean {
    const argsToFind = changeSavedArgs(variantArgs, {
      isCopied: false,
      changedArg: { argKey, value: savedArgs[argKey] },
    })
    const index = findSavedVariantIndex(variants, argsToFind, equals)
    // The template can make new objects of a class at each call, and none of them is the saved one. With extendTemplates, a
    // later run tests the saved one itself
    return (
      index === variantIndex || (index < 0 && !!isExtended && isSame(argKey))
    )
  }

  const argKeys = Object.keys(variantArgs).filter(o => !isFound(o))
  return isSame('seed') ? argKeys : [...argKeys, 'seed']
}
