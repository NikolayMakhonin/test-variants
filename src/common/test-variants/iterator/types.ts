import type { Obj } from '@flemist/simple-utils'
import type { ArgsWithSeed } from '../types'

export type ArgName<Args extends Obj> = Extract<keyof Args, string>

/** The values of each arg, as an array or as a function that gives this array for the args before it */
export type TestVariantsTemplates<Args extends Obj> = {
  [Name in keyof Args]:
    readonly Args[Name][] | ((args: Args) => readonly Args[Name][])
}

/**
 * A variant with the values that the templates give, not with copies of them. Only a saved variant can have a value that its
 * template does not give
 */
export type TemplateVariant<Args extends Obj> = {
  args: ArgsWithSeed<Args>
  /**
   * The index of the value of each arg among the values that its template gives in this variant. For a value that the
   * template does not give, it is the count of these values, so that the value comes after them
   */
  indexes: readonly number[]
}

/** A failed variant, as a limit of the other variants takes it: by the lists of its args and its place in them */
export type FailedVariant = Pick<TemplateVariant<Obj>, 'indexes'> & {
  /** For each arg, all values that its template gives in this variant */
  argValues: readonly (readonly unknown[])[]
}
