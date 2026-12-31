import type { SavedVariant } from '../../types'
import type { Template, TestArgs } from '../types'

/**
 * Gives the place of each saved variant that has args without a template, and the names of these args, as the error of a run
 * should name them. The seed needs no template
 */
export function getArgsWithoutTemplate(
  template: Template,
  savedVariants: readonly SavedVariant<TestArgs>[],
): string[] {
  return savedVariants.flatMap(({ args, location }) => {
    const names = Object.keys(args).filter(
      o => o !== 'seed' && !(o in template),
    )
    return names.length > 0 ? [`${location}: ${names.join(', ')}`] : []
  })
}
