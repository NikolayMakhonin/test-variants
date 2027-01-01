import type { RunningTest } from '../run/RunningTests'
import type { ModeConfig, TestVariantsLogFormat } from '../types'

/**
 * The end of a message, such as `, memory: 148MB (+8.8MB)`, with the change since memoryPrev in parentheses. Without
 * memoryPrev, the parentheses are missing, and without memory, the text is empty
 */
export function formatMemory(
  memory: number | null,
  memoryPrev?: null | number,
): string {
  if (memory == null) {
    return ''
  }
  const text = `, memory: ${formatBytes(memory)}`
  if (memoryPrev == null) {
    return text
  }
  const diff = memory - memoryPrev
  return `${text} (${diff < 0 ? '-' : '+'}${formatBytes(Math.abs(diff))})`
}

/** Such as `tests: 615 (5.0s), maxTime: 0.048s, async: 12` */
export function formatTestStats(
  tests: number,
  time: number,
  maxTestDuration: number,
  iterationsAsync: number,
): string {
  return `tests: ${tests} (${formatDuration(time)}), maxTime: ${formatDuration(maxTestDuration)}, async: ${iterationsAsync}`
}

/** Such as `mode[1]: backward, limitTests=100, limitTime=11m`, with each option that the mode has */
export function formatModeConfig(
  modeConfig: ModeConfig,
  modeIndex: number,
): string {
  const { mode, ...options } = modeConfig
  const { limitTime } = options
  const values = {
    ...options,
    limitTime: limitTime == null ? null : formatDuration(limitTime),
  }
  let result = `mode[${modeIndex}]: ${mode}`
  for (const [name, value] of Object.entries(values)) {
    if (value != null) {
      result += `, ${name}=${value}`
    }
  }
  return result
}

/** Each message of the log begins with this mark, and so does the text that the error of a run has about its variant */
export const LOG_PREFIX = '[test-variants]'

/**
 * The text that names a failed test: its args, and in a line of its own its index, such as `test index: 5`. `format` gives
 * the text of the args
 */
export function formatErrorVariant(
  args: unknown,
  testIndex: number,
  format: TestVariantsLogFormat,
): string {
  return `error variant: ${format(args)}\ntest index: ${testIndex}`
}

/** The same for a test that still runs, with the time in milliseconds that it has taken at least */
export function formatLongTest(
  { index, args }: RunningTest,
  time: number,
  format: TestVariantsLogFormat,
): string {
  return `still running after ${formatDuration(time)}, variant: ${format(args)}\ntest index: ${index}`
}

/* eslint-disable @typescript-eslint/no-magic-numbers -- The numbers are those of the units, such as 60 seconds of a minute,
   and counts of digits after the point */
/** Such as `0.048s`, `0.14s`, `5.0s`, `12s`, `1.5m`, or `11h` */
function formatDuration(ms: number): string {
  const seconds = ms / 1000
  if (seconds < 1) {
    return `${seconds.toFixed(seconds < 0.1 ? 3 : 2)}s`
  }
  if (seconds < 60) {
    return `${formatAmount(seconds)}s`
  }
  const minutes = seconds / 60
  return minutes < 60
    ? `${formatAmount(minutes)}m`
    : `${formatAmount(minutes / 60)}h`
}

/** Such as `8.8MB`, `148MB`, or `1.5GB` */
function formatBytes(bytes: number): string {
  const megabytes = bytes / 1024 ** 2
  return megabytes < 1024
    ? `${formatAmount(megabytes)}MB`
    : `${formatAmount(megabytes / 1024)}GB`
}

/** With one digit after the point below 10, and without one from 10 on */
function formatAmount(amount: number): string {
  return amount.toFixed(amount < 10 ? 1 : 0)
}
/* eslint-enable @typescript-eslint/no-magic-numbers */
