import type { ModeConfig } from '../types'

export const PARALLEL_MAX = 10
export const TIME_MAX = 10
export const TEST_DURATION_MAX = 3
export const LIMIT_RANDOM_MODE_DEFAULT = 10
export const ITERATIONS_SYNC = 10
export const ITERATIONS_ASYNC = 1000000
export const MODES_DEFAULT: readonly ModeConfig[] = Object.freeze([
  { mode: 'forward' },
])
