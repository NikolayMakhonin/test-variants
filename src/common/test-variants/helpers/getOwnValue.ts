/**
 * Like obj[key], but gives undefined for a key that the object only inherits. For example, each object inherits
 * `constructor` from Object.prototype
 */
export function getOwnValue<T extends object, Key extends keyof T>(
  obj: T,
  key: Key,
): T[Key] | undefined {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined
}
