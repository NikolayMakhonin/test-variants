import {
  type Random,
  randomBoolean,
  randomInt,
  randomItem,
} from '@flemist/simple-utils'
import type { SavedArgsChange } from '../helpers/changeSavedArgs'
import { InstanceValue } from '../helpers/InstanceValue'
import type { StressTestArgs, TemplateValue } from '../types'
import { generateBoolean } from './primitives'

/** Above the largest number that generateTemplate gives, so that a changed arg can also get a value that no template has */
const NUMBER_MAX = 3

/**
 * Generates what the store of a run makes of the args that the run saves: it gives all of them back, or copies of them.
 * In half of the changes, one arg, which can be the seed, is missing or has another value
 */
export function generateSavedArgsChange(
  rnd: Random,
  options: Pick<StressTestArgs, 'withSavedArgsChange'>,
  argKeys: readonly string[],
): SavedArgsChange {
  if (!generateBoolean(rnd, options.withSavedArgsChange)) {
    return { isCopied: false, changedArg: null }
  }
  return {
    isCopied: randomBoolean(rnd),
    changedArg: randomBoolean(rnd)
      ? {
          argKey: randomItem(rnd, [...argKeys, 'seed']),
          value: generateChangedValue(rnd),
        }
      : null,
  }
}

function generateChangedValue(rnd: Random): TemplateValue | undefined {
  const value = randomInt(rnd, 0, NUMBER_MAX + 1)
  return randomItem(rnd, [
    undefined,
    value,
    Object.freeze({ value }),
    new InstanceValue(value),
  ])
}
