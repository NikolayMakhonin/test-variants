import type { Mutable, Obj } from '@flemist/simple-utils'
import type { Equals, LimitArgOnError } from 'src/common/test-variants/types'

export type TestVariantsTemplateValues<Value> = readonly Value[]

export type TestVariantsTemplateFunc<Args extends Obj, Value> = (
  args: Args,
) => readonly Value[]

export type TestVariantsTemplate<Args extends Obj, Value> =
  TestVariantsTemplateValues<Value> | TestVariantsTemplateFunc<Args, Value>

export type ArgName<Args extends Obj> = Extract<keyof Args, string>

export type TestVariantsTemplates<Args extends Obj> = {
  [key in keyof Args]: TestVariantsTemplate<Args, Args[key]>
}

export type TestVariantsTemplatesExtra<Args extends Obj> = {
  [key in ArgName<Args>]?: Mutable<TestVariantsTemplateValues<Args[key]>>
}

export type TestVariantsTemplatesWithExtra<
  Args extends Obj,
  Extra extends Obj,
> = {
  templates: TestVariantsTemplates<Args>
  extra: TestVariantsTemplatesExtra<Extra>
}

/** State required for variant navigation */
export type VariantNavigationState<Args extends Obj> = {
  // Variant args
  args: Args
  // Arg names
  argsNames: ArgName<Args>[]
  // Value index by arg index
  indexes: number[]
  // Possible values by arg index
  argValues: (readonly any[])[]
  // Max value index by arg index
  argLimits: (number | null)[]
  // Repeat index for the same variant if attemptsPerVariant > 1
  attempts: number
  templates: TestVariantsTemplatesWithExtra<Args, any>
  limitArgOnError: null | boolean | LimitArgOnError
  equals: null | Equals
  // When true, error variant (limit point) is included in iteration
  includeErrorVariant: boolean
}

/** Extended templates type that allows additional args beyond the base Args type */
export type TestVariantsTemplatesExt<
  Args extends Obj,
  ArgsExtra extends Obj,
> = TestVariantsTemplates<{
  [key in keyof Args | keyof ArgsExtra]: key extends keyof Args
    ? Args[key]
    : key extends keyof ArgsExtra
      ? ArgsExtra[key]
      : never
}> & {
  /** Use getSeed option instead */
  seed?: never
}
