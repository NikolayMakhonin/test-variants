import { formatAny } from '@flemist/simple-utils'

const LOG_LAST_MAX = 1000
const logLast: string[] = []

function formatObject(obj: unknown): string {
  return formatAny(obj, { pretty: true, maxDepth: 5, maxItems: 50 })
}

/** Logs the values as one message, and keeps the last messages for __getStressTestLogLast */
export function log(...args: unknown[]): void {
  const message = args
    .map(a => (typeof a === 'string' ? a : formatObject(a)))
    .join(' ')
  logLast.push(message)
  if (logLast.length > LOG_LAST_MAX) {
    logLast.shift()
  }
  console.log(message)
}

/** Logs each property of the object between tags with its name */
export function logProperties(obj: object): void {
  for (const [name, value] of Object.entries(obj)) {
    log(`<${name}>`)
    log(value)
    log(`</${name}>`)
  }
}

function getLogLast(): string {
  return logLast.join('\n')
}

export function resetLog(): void {
  logLast.length = 0
}

// For the retrieval of the log of a stress test
;(
  globalThis as { __getStressTestLogLast?: typeof getLogLast }
).__getStressTestLogLast = getLogLast
