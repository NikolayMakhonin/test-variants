import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  combineAbortSignals,
  type IClockTime,
  isPromiseLike,
  type PromiseLikeOrValue,
  TIMEOUT_MAXIMUM,
  TimeoutError,
} from '@flemist/simple-utils'

export function createTimeoutError(timeout: number): TimeoutError {
  return new TimeoutError(`[test-variants] test timeout ${timeout}ms exceeded`)
}

/**
 * Calls func and gives its result. If this is a promise, the wait for it ends at the timeout: the given promise rejects
 * with a TimeoutError. The signal of func aborts then, and it also aborts together with abortSignal, but this does not end
 * the wait. The timeout is in milliseconds of clockTime, counted from timeStart. Nothing interrupts func while it blocks
 * the thread, so a call that ends by itself can have taken longer
 */
// eslint-disable-next-line sonarjs/function-return-type -- A result that is no promise comes back as it is, so that a sync test stays sync
export function callWithTimeout<Result>(
  func: (abortSignal: IAbortSignalFast) => PromiseLikeOrValue<Result>,
  abortSignal: IAbortSignalFast,
  timeout: number,
  timeStart: number,
  clockTime: IClockTime,
): PromiseLikeOrValue<Result> {
  const abortController = new AbortControllerFast()
  const promiseOrValue = func(
    combineAbortSignals(abortSignal, abortController.signal),
  )
  if (!isPromiseLike(promiseOrValue)) {
    return promiseOrValue
  }

  return new Promise((resolve, reject) => {
    function interrupt(): void {
      const error = createTimeoutError(timeout)
      // Before the abort, because abort() throws if a callback of the signal does
      reject(error)
      abortController.abort(error)
    }

    // Timers drop the fraction of their time, and in Node.js they can fire up to 1 ms too early. So the time is rounded up
    // and gets 1 ms more. It has a maximum, because the timeout can be Infinity
    const timeLeft = Math.ceil(timeStart + timeout - clockTime.value()) + 1
    const timer: unknown = clockTime.setTimeout(
      interrupt,
      Math.min(timeLeft, TIMEOUT_MAXIMUM),
    )

    promiseOrValue.then(
      value => {
        clockTime.clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clockTime.clearTimeout(timer)
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- func can throw a value of any type
        reject(error)
      },
    )
  })
}
