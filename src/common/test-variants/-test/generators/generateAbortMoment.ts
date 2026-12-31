import { type Random, randomInt, randomItem } from '@flemist/simple-utils'
import type { StressTestArgs } from '../types'
import type { CallbackName, CallbackTypes } from './generateCallbackTypes'
import { generateBoolean } from './primitives'

// Chosen by a measurement of how often the randomized test finds a defect put into the library. With 3 and with 30, it
// found the defects as often, within the noise of the measurement
const ABORT_TESTS_MAX = 10

/**
 * When the run is aborted from outside: at the start or at the end of the test with the index `tests`, or right before the
 * end of the save of its variant or of a callback of this test. For onModeChange, it is the call that comes after so many
 * tests
 */
export type AbortMoment = {
  tests: number
  place: 'start' | 'end' | 'save' | CallbackName
}

const PLACES: readonly AbortMoment['place'][] = [
  'start',
  'end',
  'save',
  'onStart',
  'onEnd',
  'onError',
  'onModeChange',
]

/** Picks the moment of an abort from outside, or null for a run without it. The run can also end before this moment */
export function generateAbortMoment(
  rnd: Random,
  options: StressTestArgs,
  callbackTypes: CallbackTypes,
  hasStore: boolean,
): AbortMoment | null {
  if (!generateBoolean(rnd, options.withAbort)) {
    return null
  }
  const places = PLACES.filter(o => {
    if (o === 'save') {
      return hasStore
    }
    return o === 'start' || o === 'end' || callbackTypes[o] !== 'none'
  })
  return {
    tests: randomInt(rnd, 0, ABORT_TESTS_MAX + 1),
    place: randomItem(rnd, places),
  }
}
