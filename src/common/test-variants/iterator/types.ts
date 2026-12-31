import type { Obj } from '@flemist/simple-utils'
import type { ArgsWithSeed } from '../types'

export type ArgName<Args extends Obj> = Extract<keyof Args, string>

/** The values of each arg, as an array or as a function that gives this array for the args before it */
export type TestVariantsTemplates<Args extends Obj> = {
  [Name in keyof Args]:
    readonly Args[Name][] | ((args: Args) => readonly Args[Name][])
}

/** A variant with the values that the templates give, not with copies of them */
export type TemplateVariant<Args extends Obj> = {
  args: ArgsWithSeed<Args>
  /** The index of the value of each arg among the values of its template */
  indexes: readonly number[]
}

/** A failed variant, as a limit of the other variants takes it: by the lists of its args and its place in them */
export type FailedVariant = {
  /** For each arg, all values that its template has given for this variant */
  argValues: readonly (readonly unknown[])[]
  /** For each arg, the index of its value among them */
  indexes: readonly number[]
}
