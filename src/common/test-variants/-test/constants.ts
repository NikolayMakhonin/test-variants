import type { RequiredNonNullable } from '@flemist/simple-utils'
import type { LogOptions } from './types'

export const TEST_DURATION_MAX = 3
// Longer than any timeout of the generators, so with a timeout, such a test never ends by itself
export const TEST_DURATION_LONG = 260
/** What the log shows when the options leave it open, by the comments of TestVariantsLogOptions */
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
