import {
  type Random,
  randomBoolean,
  randomInt,
  randomItem,
} from '@flemist/simple-utils'

/** Gives the option as it is, or true or false at random when it is null */
export function generateBoolean(rnd: Random, option: null | boolean): boolean {
  return option ?? randomBoolean(rnd)
}

/**
 * Gives the value of an option. When it is the default of this option, it can also come as null or undefined, because
 * both should mean the same
 */
export function generateOptional<T>(
  rnd: Random,
  value: T,
  valueDefault: T,
): T | null | undefined {
  return value === valueDefault
    ? randomItem(rnd, [value, null, undefined])
    : value
}

/** Picks a number from 0 to max. Each of 0, 1, and 2 comes as often as all the numbers above them together */
export function generateBoundaryInt(rnd: Random, max: number): number {
  const value = randomInt(rnd, 0, Math.min(max, 3) + 1)
  return value < 3 ? value : randomInt(rnd, 3, max + 1)
}

// Chosen by a measurement of the time in which the randomized test finds a defect put into the library. With 0.01 and
// 0.02 it missed more of the defects that only a count of 0 shows. With 0.2 it found the other defects 1.7 times slower
const ZERO_PROBABILITY = 0.05

/**
 * Picks a count from 1 to max, and rarely 0. A count of 0 mostly leaves a run without any test, and such a run shows
 * hardly any defect
 */
export function generateCount(rnd: Random, max: number): number {
  return randomBoolean(rnd, ZERO_PROBABILITY) ? 0 : randomInt(rnd, 1, max + 1)
}

/**
 * Picks a limit of tests for something that makes `count` tests without it: 1, one less than the count, the count,
 * one more, or any number between 1 and the count. Rarely picks 0, for the same reason as generateCount
 */
export function generateLimit(rnd: Random, count: number): number {
  if (randomBoolean(rnd, ZERO_PROBABILITY)) {
    return 0
  }
  const between = randomInt(rnd, 1, Math.max(count, 1) + 1)
  return Math.max(1, randomItem(rnd, [1, count - 1, count, count + 1, between]))
}
