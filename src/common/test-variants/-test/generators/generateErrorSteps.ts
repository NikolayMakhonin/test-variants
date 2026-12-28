import { type Random, randomItem } from '@flemist/simple-utils'
import type { StressTestArgs, TestStep } from '../types'
import type { CallbackTypes } from './generateCallbackTypes'
import { generateBoolean } from './primitives'

/**
 * The steps that can throw in one test when a callback throws too. The callback is always the last one, because no other
 * step of the test comes after its error
 */
const CALLBACK_ERROR_STEPS: readonly (readonly TestStep[])[] = [
  ['onStart'],
  ['onEnd'],
  ['test', 'onEnd'],
  ['test', 'onError'],
]

/** Picks the steps that throw in a failing test: the test alone, or also one of the callbacks that the run has */
export function generateErrorSteps(
  rnd: Random,
  options: StressTestArgs,
  callbackTypes: CallbackTypes,
): readonly TestStep[] {
  if (!generateBoolean(rnd, options.withCallbackErrors)) {
    return ['test']
  }
  const choices = CALLBACK_ERROR_STEPS.filter(steps =>
    steps.every(o => o === 'test' || callbackTypes[o] !== 'none'),
  )
  return randomItem(rnd, choices)
}
