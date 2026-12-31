import type { Obj } from '@flemist/simple-utils'
import type {
  ArgName,
  FailedVariant,
  TemplateVariant,
  TestVariantsTemplates,
} from '../../iterator/types'

/** Gives the variant of the templates whose values have these indexes. Calls each template function once */
export function getVariantByIndexes<Args extends Obj>(
  templates: TestVariantsTemplates<Args>,
  indexes: readonly number[],
): TemplateVariant<Args> & FailedVariant {
  const args = {} as Args
  const argNames = Object.keys(templates) as ArgName<Args>[]
  const argValues = argNames.map((argName, i) => {
    const template = templates[argName]
    const values: readonly Args[typeof argName][] =
      typeof template === 'function' ? template(args) : template
    if (!(indexes[i] in values)) {
      throw new Error(
        `[test][getVariantByIndexes] the template of ${argName} has no value with the index ${indexes[i]}`,
      )
    }
    args[argName] = values[indexes[i]]
    return values
  })
  return { args, argValues, indexes }
}
