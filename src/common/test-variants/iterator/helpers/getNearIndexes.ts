/**
 * Gives the indexes of the variants near a failed one. In each of them, one arg has moved toward its first value. First
 * each arg moves there by the whole distance, then each one by a half of it, a quarter, and so on to 1
 */
export function getNearIndexes(indexes: readonly number[]): number[][] {
  const result: number[][] = []
  const maxIndex = Math.max(...indexes)
  // QuickCheck and fast-check make a failing number smaller by the same steps. An arg that plays no part in the error gets
  // its first value by the first of them, while the smaller ones find the first value that still fails
  // see: https://github.com/dubzzz/fast-check/blob/main/packages/fast-check/src/arbitrary/_internals/helpers/ShrinkInteger.ts
  // eslint-disable-next-line @typescript-eslint/no-magic-numbers -- The 2 halves the steps in each round, as the comments say
  for (let divider = 1; divider <= maxIndex; divider *= 2) {
    for (let i = 0, len = indexes.length; i < len; i++) {
      const step = Math.floor(indexes[i] / divider)
      if (step > 0) {
        const near = [...indexes]
        near[i] -= step
        result.push(near)
      }
    }
  }
  return result
}
