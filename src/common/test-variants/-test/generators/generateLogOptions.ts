import { type Random, randomBoolean } from '@flemist/simple-utils'
import type { TestVariantsLogType } from '../../types'
import { LOG_OPTIONS_DEFAULT, TEST_DURATION_LONG } from '../constants'
import type { LogOptions, StressTestArgs } from '../types'
import {
  generateBoolean,
  generateBoundaryInt,
  generateOptional,
} from './primitives'

// With 3 or 30 in place of 10, the randomized test finds a defect put into the library about as often, by a measurement
const PROGRESS_INTERVAL_MAX = 10
/**
 * How many times longer the interval is in a run with tests of TEST_DURATION_LONG. Such a test then sees up to 13 messages.
 * Without this factor, it saw up to 260, and a few runs in a million took many minutes in WebKit
 */
const LONG_FACTOR = 20

/** Generates what the log of a run shows. testDurations is how long its tests take */
export function generateLogOptions(
  rnd: Random,
  options: StressTestArgs,
  testDurations: readonly number[],
): LogOptions {
  const { withLog } = options
  function generateSwitch(
    type: Exclude<TestVariantsLogType, 'progress'>,
  ): null | undefined | boolean {
    const isEnabled = generateBoolean(rnd, withLog)
    return generateOptional(rnd, isEnabled, LOG_OPTIONS_DEFAULT[type])
  }
  const progressDefault = LOG_OPTIONS_DEFAULT.progress
  const isLong = testDurations.includes(TEST_DURATION_LONG)
  // The default comes as often as each of 0, 1, and 2
  const interval = randomBoolean(rnd, 0.2)
    ? progressDefault
    : generateBoundaryInt(rnd, PROGRESS_INTERVAL_MAX) *
      (isLong ? LONG_FACTOR : 1)
  const progress = generateBoolean(rnd, withLog) && interval
  return {
    replay: generateSwitch('replay'),
    start: generateSwitch('start'),
    progress: generateOptional(rnd, progress, progressDefault),
    completed: generateSwitch('completed'),
    error: generateSwitch('error'),
    modeChange: generateSwitch('modeChange'),
    debug: generateSwitch('debug'),
  }
}
