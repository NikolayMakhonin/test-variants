import { TimeoutError } from '@flemist/simple-utils'

/** Whether both errors tell of the same timeout */
export function isSameTimeout(a: unknown, b: unknown): boolean {
  return (
    a instanceof TimeoutError &&
    b instanceof TimeoutError &&
    a.message === b.message
  )
}
