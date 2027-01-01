import type { TestVariantsLogOptions } from '../../types'

/** Creates log options that add the messages about errors to the given ones */
export function createErrorLog(messages: string[]): TestVariantsLogOptions {
  return {
    func: (type, message) => {
      if (type === 'error') {
        messages.push(message)
      }
    },
    // JSON with the message alone in place of an error, because the stacks differ between browsers
    format: obj =>
      JSON.stringify(obj, (_key, value: unknown) =>
        value instanceof Error ? value.message : value,
      ),
  }
}
