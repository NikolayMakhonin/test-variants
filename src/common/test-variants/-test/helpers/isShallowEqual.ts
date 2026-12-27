/** Whether both objects have the same keys with identical values. A copy of a value is another value */
export function isShallowEqual<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(a) as (keyof T)[]
  return (
    keys.length === Object.keys(b).length &&
    keys.every(o => o in b && a[o] === b[o])
  )
}
