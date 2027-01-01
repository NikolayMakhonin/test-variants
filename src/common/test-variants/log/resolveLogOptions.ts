import { formatAny } from '@flemist/simple-utils'
import type {
  TestVariantsLogFormat,
  TestVariantsLogFunc,
  TestVariantsLogOptions,
  TestVariantsLogType,
  TestVariantsRunOptions,
} from '../types'

export type LogOptionsResolved = {
  progressInterval: number
  debug: boolean
  /** Null in a run without a log */
  func: TestVariantsLogFunc | null
  format: TestVariantsLogFormat
}

const PROGRESS_INTERVAL_DEFAULT = 5000

/** Resolves the option `log` of a run. Each value that it leaves out gets its default */
export function resolveLogOptions(
  log: TestVariantsRunOptions['log'],
): LogOptionsResolved {
  const { progressInterval, debug, func, format }: TestVariantsLogOptions =
    typeof log === 'object' ? (log ?? {}) : {}
  return {
    progressInterval: progressInterval ?? PROGRESS_INTERVAL_DEFAULT,
    debug: !!debug,
    func: log === false ? null : (func ?? logToConsole),
    format: format ?? formatLogValue,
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
