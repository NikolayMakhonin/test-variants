import type { Obj } from '@flemist/simple-utils'

export type ArgName<Args extends Obj> = Extract<keyof Args, string>

/** The values of each arg, as an array or as a function that gives this array for the args before it */
export type TestVariantsTemplates<Args extends Obj> = {
  [Name in keyof Args]:
    readonly Args[Name][] | ((args: Args) => readonly Args[Name][])
}
