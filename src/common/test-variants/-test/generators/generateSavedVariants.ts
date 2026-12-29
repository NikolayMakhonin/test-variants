import {
  type Random,
  randomBoolean,
  randomInt,
  randomItem,
} from '@flemist/simple-utils'
import type { SavedVariant } from '../../run/types'
import { deepFreezeJsonLike } from '../helpers/deepFreezeJsonLike'
import { getVariants, type Variant } from '../helpers/getVariants'
import type {
  StressTestArgs,
  Template,
  TemplateValue,
  TestArgs,
} from '../types'
import { generateCount } from './primitives'

/** Values that no template has. generateTemplate makes smaller ones */
const UNKNOWN_VALUES: readonly TemplateValue[] = [
  10,
  Object.freeze({ value: 11 }),
]

/**
 * Generates what the store of a run holds, the newest variant first. About half of them are variants of the template, and
 * the others differ from these by one arg. Their objects are those of the template, or copies of them, as a file would give
 * them
 */
export function generateSavedVariants(
  rnd: Random,
  options: Pick<StressTestArgs, 'savedVariantsCountMax'>,
  template: Template,
): SavedVariant<TestArgs>[] {
  const variants = getVariants(template)
  const count = generateCount(rnd, options.savedVariantsCountMax)
  return Array.from({ length: count }, (_, index) => {
    const args = generateSavedArgs(rnd, Object.keys(template), variants)
    if (randomBoolean(rnd)) {
      // Another seed than any that the function getSeed of the randomized test gives
      args.seed = -1 - index
    }
    const savedVariant = {
      args: randomBoolean(rnd)
        ? (JSON.parse(JSON.stringify(args)) as TestArgs)
        : args,
      location: `the place ${index}`,
    }
    deepFreezeJsonLike(savedVariant)
    return savedVariant
  })
}

/** Takes the args of a random variant, and sometimes changes them into args that the template does not give */
function generateSavedArgs(
  rnd: Random,
  argKeys: readonly string[],
  variants: readonly Variant[],
): TestArgs {
  const args: TestArgs =
    variants.length > 0
      ? { ...randomItem(rnd, variants).args }
      : Object.fromEntries(
          argKeys.map(key => [key, randomItem(rnd, UNKNOWN_VALUES)]),
        )
  if (argKeys.length === 0 || randomBoolean(rnd)) {
    return args
  }
  const argKey = randomItem(rnd, argKeys)
  return randomItem(rnd, [
    { ...args, [argKey]: randomItem(rnd, UNKNOWN_VALUES) },
    // As if the arg had got its template only after the save
    Object.fromEntries(Object.entries(args).filter(([key]) => key !== argKey)),
    // As if the arg had lost its template after the save
    { ...args, argWithoutTemplate: randomInt(rnd, 0, 2) },
  ])
}
