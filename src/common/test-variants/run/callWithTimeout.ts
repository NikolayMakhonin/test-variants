import {
  AbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  combineAbortSignals,
  type IClock,
  isPromiseLike,
  type PromiseLikeOrValue,
  TIMEOUT_MAXIMUM,
  TimeoutError,
} from '@flemist/simple-utils'
import type { RunLogger } from '../log/RunLogger'
import { abortWithErrorLog } from './abortWithErrorLog'

export function createTimeoutError(timeout: number): TimeoutError {
  return new TimeoutError(`[test-variants] test timeout ${timeout}ms exceeded`)
}

type TimeoutOptions = {
  clockInternal: IClock
  runLogger: Pick<RunLogger, 'logError'>
}

/**
 * Calls func and gives its result. If this is a promise, the wait for it ends at the timeout: the given promise rejects
 * with a TimeoutError. The signal of func aborts then, and it also aborts together with abortSignal, but this does not end
 * the wait. The timeout is in milliseconds of clockInternal, counted from timeStart. Nothing interrupts func while it
 * blocks the thread, so a call that ends by itself can have taken longer
 */
// eslint-disable-next-line sonarjs/function-return-type -- A result that is no promise comes back as it is, so that a sync test stays sync
export function callWithTimeout<Result>(
  func: (abortSignal: IAbortSignalFast) => PromiseLikeOrValue<Result>,
  abortSignal: IAbortSignalFast,
  timeout: number,
  timeStart: number,
  // With a parameter for each of them, a sync test with a timeout took 5 to 12% more time
  options: TimeoutOptions,
): PromiseLikeOrValue<Result> {
  const abortController = new AbortControllerFast()
  const promiseOrValue = func(
    combineAbortSignals(abortSignal, abortController.signal),
  )
  if (!isPromiseLike(promiseOrValue)) {
    return promiseOrValue
  }

  const { runLogger } = options
  const clockTime = options.clockInternal.time
  return new Promise((resolve, reject) => {
    function interrupt(): void {
      const error = createTimeoutError(timeout)
      reject(error)
      abortWithErrorLog(abortController, error, runLogger)
    }

    // Timers drop the fraction of their time, and in Node.js they can fire up to 1 ms too early. So the time is rounded up
    // and gets 1 ms more. It has a maximum, because the timeout can be Infinity
    const remainingTime = Math.ceil(timeStart + timeout - clockTime.value()) + 1
    const timer: unknown = clockTime.setTimeout(
      interrupt,
      Math.min(remainingTime, TIMEOUT_MAXIMUM),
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
