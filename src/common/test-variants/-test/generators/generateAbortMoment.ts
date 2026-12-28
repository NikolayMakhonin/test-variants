import { type Random, randomBoolean, randomInt } from '@flemist/simple-utils'
import type { StressTestArgs } from '../types'
import { generateBoolean } from './primitives'

// Chosen by a measurement of how often the randomized test finds a defect put into the library. With 3 and with 30, it
// found the defects as often, within the noise of the measurement
const ABORT_TESTS_MAX = 10

/** When the run is aborted from outside: at the start or at the end of the test with the index `tests` */
export type AbortMoment = {
  tests: number
  place: 'start' | 'end'
}

/** Picks the moment of an abort from outside, or null for a run without it. The run can also end before this moment */
export function generateAbortMoment(
  rnd: Random,
  options: StressTestArgs,
): AbortMoment | null {
  return generateBoolean(rnd, options.withAbort)
    ? {
        tests: randomInt(rnd, 0, ABORT_TESTS_MAX + 1),
        place: randomBoolean(rnd) ? 'start' : 'end',
      }
    : null
}
