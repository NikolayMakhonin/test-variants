import { type Random, randomFloat, runWithFinally } from '@flemist/simple-utils'

/** Runs the function to its end. Until then, Math.random gives numbers of rnd */
export function runWithMathRandom<T>(
  rnd: Random,
  func: () => Promise<T>,
): Promise<T> {
  const mathRandom = Math.random
  Math.random = () => randomFloat(rnd, 0, 1)
  return runWithFinally(null, func, () => {
    Math.random = mathRandom
  })
}
