import type { RequiredNonNullable } from '@flemist/simple-utils'
import type { LogOptions } from './types'

export const TEST_DURATION_MAX = 3
// Longer than any timeout of the generators, so with a timeout, such a test never ends by itself
export const TEST_DURATION_LONG = 260
export const ITERATIONS_SYNC = 10
// Reaches the defaults of GC_Iterations and GC_IterationsAsync at once. So with a default, the run waits for the garbage
// collection after each async test
export const ITERATIONS_ASYNC = 1000000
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
