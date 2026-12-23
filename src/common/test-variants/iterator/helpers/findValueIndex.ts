/** Find index of value in array; returns -1 if not found */
export function findValueIndex<T>(
  values: readonly T[],
  value: T,
  equals?: null | ((a: T, b: T) => boolean),
): number {
  for (let i = 0, len = values.length; i < len; i++) {
    // Object.is finds NaN and tells 0 from -0, while === does neither
    if (equals ? equals(values[i], value) : Object.is(values[i], value)) {
      return i
    }
  }
  return -1
}
