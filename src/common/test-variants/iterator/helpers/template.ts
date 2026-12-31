import type { Obj } from '@flemist/simple-utils'
import { getOwnValue } from '../../helpers/getOwnValue'
import type { ArgName, TestVariantsTemplates } from '../types'

/**
 * Gives the same templates, but each function gets a new object with the args before its own one alone, and a read of any
 * other arg throws. If such a read gave undefined, the run could test other variants than the user means, and nothing
 * would tell it
 */
export function restrictTemplateArgs<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
): TestVariantsTemplates<Args> {
  const result = { ...templates }
  const argNames = Object.keys(templates) as ArgName<Args>[]
  for (let i = 0, len = argNames.length; i < len; i++) {
    const template = templates[argNames[i]]
    if (typeof template === 'function') {
      const createArgsBefore = createArgsBeforeFactory(argNames, i)
      result[argNames[i]] = (args: Args) => template(createArgsBefore(args))
    }
  }
  return result
}

/** Gives a function that copies the args before this one into a new object, on which a read of any other arg throws */
function createArgsBeforeFactory<Args extends Obj>(
  argNames: readonly ArgName<Args>[],
  argIndex: number,
): (args: Args) => Args {
  const argName = argNames[argIndex]
  // Each new object has it as its prototype, so a read of an arg that the object lacks comes to a getter here
  const prototype = {}
  for (const name of argNames.slice(argIndex)) {
    Object.defineProperty(prototype, name, {
      get() {
        throw new Error(
          `[test-variants] the template of ${argName} reads the arg ${name}, which does not stand before ${argName} in the templates, so it has no value yet`,
        )
      },
    })
  }
  return args => {
    const argsBefore = Object.create(prototype) as Args
    for (let i = 0; i < argIndex; i++) {
      argsBefore[argNames[i]] = args[argNames[i]]
    }
    return argsBefore
  }
}

/** Gives for each arg all values that its template gives in the variant with these args */
export function getArgValues<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  args: Args,
): (readonly unknown[])[] {
  const argNames = Object.keys(templates) as ArgName<Args>[]
  return argNames.map((argName): readonly unknown[] => {
    const template = templates[argName]
    return typeof template === 'function' ? template(args) : template
  })
}

/** Gives the names of the args that have no template, except the seed, which comes from getSeed */
export function getArgNamesWithoutTemplate<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  args: Args,
): string[] {
  return (Object.keys(args) as ArgName<Args>[]).filter(
    o => o !== 'seed' && !getOwnValue(templates, o),
  )
}
