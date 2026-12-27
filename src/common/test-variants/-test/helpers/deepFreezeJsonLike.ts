/** Freezes an object or an array with every object and array inside of it. Any other value stays as it is */
export function deepFreezeJsonLike(value: unknown): void {
  if (value == null || typeof value !== 'object') {
    return
  }
  Object.freeze(value)
  for (const item of Object.values(value)) {
    deepFreezeJsonLike(item)
  }
}
