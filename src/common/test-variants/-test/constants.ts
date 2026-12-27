import type { RequiredNonNullable } from '@flemist/simple-utils'
import type { ModeConfig } from '../types'
import type { LogOptions } from './types'

export const PARALLEL_MAX = 10
export const TIME_MAX = 10
export const TEST_DURATION_MAX = 3
// How long a test can run on after its timeout. The library looks only every 100 ms whether a timeout has passed
export const TIMEOUT_DELAY_MAX = 100
// Longer than TIMEOUT_DELAY_MAX and any timeout of the generators together. So with a timeout, such a test never ends by
// itself
export const TEST_DURATION_LONG = 260
export const ABORT_TESTS_MAX = 10
export const LIMIT_RANDOM_MODE_DEFAULT = 10
export const ITERATIONS_SYNC = 10
export const ITERATIONS_ASYNC = 1000000
export const MODES_DEFAULT: readonly ModeConfig[] = Object.freeze([
  { mode: 'forward' },
])
/** What the log shows by the README when the options leave it open */
export const LOG_OPTIONS_DEFAULT: RequiredNonNullable<LogOptions> =
  Object.freeze({
    replay: true,
    start: true,
    progress: 5000,
    completed: true,
    error: true,
    modeChange: true,
    debug: false,
  })
