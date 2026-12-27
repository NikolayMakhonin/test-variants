import { resetLog } from './helpers/log'

let logEnabled = false

/** Whether the randomized test logs its steps */
export function isLogEnabled(): boolean {
  return logEnabled
}

/** Runs the function with the log of the randomized test, and drops the messages that came before */
export async function runWithLogs(func: () => Promise<void>): Promise<void> {
  logEnabled = true
  resetLog()
  try {
    await func()
  } finally {
    logEnabled = false
  }
}
