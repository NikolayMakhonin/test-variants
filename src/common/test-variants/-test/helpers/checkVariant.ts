import { formatAny } from '@flemist/simple-utils'
import type { Template, TestArgs } from '../types'

/** Checks that the args of a test are a variant of the template. An object must be the one of the template, not a copy */
export function checkVariant(
  template: Template,
  argKeys: readonly string[],
  args: TestArgs,
): void {
  const argsBefore: TestArgs = {}
  for (let i = 0, len = argKeys.length; i < len; i++) {
    const key = argKeys[i]
    const argTemplate = template[key]
    const values =
      typeof argTemplate === 'function' ? argTemplate(argsBefore) : argTemplate
    if (!values.includes(args[key])) {
      throw new Error(
        `[test][checkVariant] args ${formatAny(args)} are no variant of the template, which gives ${formatAny(values)} for ${key}`,
      )
    }
    argsBefore[key] = args[key]
  }
}
