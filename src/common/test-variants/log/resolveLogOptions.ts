import { formatAny, type RequiredNonNullable } from '@flemist/simple-utils'
import type { TestVariantsLogOptions, TestVariantsLogType } from '../types'

/** The log options with a value for each of them */
export type LogOptionsResolved = RequiredNonNullable<TestVariantsLogOptions> & {
  progress: false | number
}

const LOG_OPTIONS_DEFAULT: LogOptionsResolved = {
  replay: true,
  start: true,
  progress: 5000,
  completed: true,
  error: true,
  modeChange: true,
  debug: false,
  func: logToConsole,
  format: formatLogValue,
}

/** The options of a run without a log */
const LOG_OPTIONS_OFF: LogOptionsResolved = {
  ...LOG_OPTIONS_DEFAULT,
  replay: false,
  start: false,
  progress: false,
  completed: false,
  error: false,
  modeChange: false,
}

/** Resolves the option `log` of a run. Each value that it leaves out gets its default */
// eslint-disable-next-line complexity -- Most of it is the choice between a value and its default, once for each option
export function resolveLogOptions(
  options: null | undefined | boolean | TestVariantsLogOptions,
): LogOptionsResolved {
  if (options === false) {
    return LOG_OPTIONS_OFF
  }
  if (options == null || options === true) {
    return LOG_OPTIONS_DEFAULT
  }
  return {
    replay: options.replay ?? LOG_OPTIONS_DEFAULT.replay,
    start: options.start ?? LOG_OPTIONS_DEFAULT.start,
    progress:
      options.progress == null || options.progress === true
        ? LOG_OPTIONS_DEFAULT.progress
        : options.progress,
    completed: options.completed ?? LOG_OPTIONS_DEFAULT.completed,
    error: options.error ?? LOG_OPTIONS_DEFAULT.error,
    modeChange: options.modeChange ?? LOG_OPTIONS_DEFAULT.modeChange,
    debug: options.debug ?? LOG_OPTIONS_DEFAULT.debug,
    func: options.func ?? LOG_OPTIONS_DEFAULT.func,
    format: options.format ?? LOG_OPTIONS_DEFAULT.format,
  }
}

function logToConsole(_type: TestVariantsLogType, message: string): void {
  console.log(message)
}

/** The default of the option `format` */
export function formatLogValue(value: unknown): string {
  return formatAny(value, {
    pretty: true,
    maxDepth: 20,
    maxItems: 100,
    maxStringLength: 5000,
    dontExpandClassInstances: true,
    dontExpandFunctions: true,
  })
}
