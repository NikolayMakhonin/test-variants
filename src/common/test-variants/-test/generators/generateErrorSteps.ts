import { type Random, randomItem } from '@flemist/simple-utils'
import type { StressTestArgs, TestStep } from '../types'
import type { CallbackTypes } from './generateCallbackTypes'
import { generateBoolean } from './primitives'

/** The step `repeat` fails only by the steps of a repeat */
type ErrorStep = Exclude<TestStep, 'repeat'>

/**
 * The steps that can throw in one test when not only the test itself throws. If the test does, all other steps come after its
 * error, also if some of them throw. If only a callback does, no step but the save comes after its error
 */
const CALLBACK_ERROR_STEPS: readonly (readonly ErrorStep[])[] = [
  ['onStart'],
  ['onStart', 'save'],
  ['onEnd'],
  ['onEnd', 'save'],
  ['test', 'save'],
  ['test', 'onEnd'],
  ['test', 'onError'],
  ['test', 'save', 'onEnd', 'onError'],
]

/** Picks the steps that throw in a failing test: the test alone, or also a save or callbacks that the run has */
export function generateErrorSteps(
  rnd: Random,
  options: StressTestArgs,
  callbackTypes: CallbackTypes,
  hasStore: boolean,
): readonly TestStep[] {
  if (!generateBoolean(rnd, options.withCallbackErrors)) {
    return ['test']
  }
  const choices = CALLBACK_ERROR_STEPS.filter(steps =>
    steps.every(o => {
      if (o === 'save') {
        return hasStore
      }
      return o === 'test' || callbackTypes[o] !== 'none'
    }),
  )
  return randomItem(rnd, choices)
}
