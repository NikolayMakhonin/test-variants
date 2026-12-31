import type { TemplateValue, TestArgs } from '../types'

/** What the store of a run makes of the args of a failed variant, like a file that cannot hold each value */
export type SavedArgsChange = {
  /** Whether the objects come back as copies, and those of a class as plain ones, as JSON gives them */
  isCopied: boolean
  /** The arg that comes back with this value, or without a value is missing. It is null if no other arg changes */
  changedArg: { argKey: string; value: TemplateValue | undefined } | null
}

/** Gives the args that the store gives back for the given ones */
export function changeSavedArgs(
  args: TestArgs,
  { isCopied, changedArg }: SavedArgsChange,
): TestArgs {
  const savedArgs = isCopied
    ? (JSON.parse(JSON.stringify(args)) as TestArgs)
    : args
  if (!changedArg) {
    return savedArgs
  }
  const { argKey, value } = changedArg
  const argsOthers = Object.fromEntries(
    Object.entries(savedArgs).filter(([key]) => key !== argKey),
  )
  return value === undefined ? argsOthers : { ...argsOthers, [argKey]: value }
}
