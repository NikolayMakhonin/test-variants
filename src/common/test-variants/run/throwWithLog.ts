import type { LogOptionsResolved } from '../log/logOptions'

/** Like `throw error`, but first writes the error into the log, after a text and the value for which it has come */
export function throwWithLog(
  text: string,
  value: unknown,
  error: unknown,
  logOptions: LogOptionsResolved,
): never {
  if (logOptions.error) {
    logOptions.func(
      'error',
      `[test-variants] ${text}: ${logOptions.format(value)}\n${logOptions.format(error)}`,
    )
  }
  throw error
}
