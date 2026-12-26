/**
 * Like Array.prototype.indexOf, but compares by `equals(item, value)`, or by Object.is when `equals` is missing.
 * So without `equals` it finds NaN and tells 0 from -0
 */
export function findValueIndex<T>(
  values: readonly T[],
  value: T,
  equals?: null | ((a: T, b: T) => boolean),
): number {
  for (let i = 0, len = values.length; i < len; i++) {
    if (equals ? equals(values[i], value) : Object.is(values[i], value)) {
      return i
    }
  }
  return -1
}
