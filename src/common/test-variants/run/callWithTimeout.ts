import {
  AbortControllerFast,
  type IAbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  combineAbortSignals,
  EMPTY_FUNC,
  type IClockTime,
  isPromiseLike,
  type PromiseLikeOrValue,
  promiseLikeToPromise,
  type PromiseOrValue,
  TIMEOUT_MAXIMUM,
  TimeoutError,
} from '@flemist/simple-utils'

export function createTimeoutError(timeout: number): TimeoutError {
  return new TimeoutError(`[test-variants] test timeout ${timeout}ms exceeded`)
}

/** Stands for the result of a call that has exceeded its timeout. The call can still go on */
export class InterruptedCall {
  readonly error: TimeoutError
  /** Aborts the signal of the call, which nobody has done yet. A subscriber of this signal can throw an error then */
  readonly abortController: IAbortControllerFast
  /**
   * Ends with the call, but at the latest when its timeout has passed once more. If the call fails until then, it rejects with
   * the error of the call, unless this is the reason by which its signal has aborted
   */
  readonly ended: Promise<unknown>

  constructor(
    error: TimeoutError,
    abortController: IAbortControllerFast,
    ended: Promise<unknown>,
  ) {
    this.error = error
    this.abortController = abortController
    this.ended = ended
  }
}

/**
 * Calls func and gives its result. If this is a promise, the wait for it ends at the timeout, and the given promise then
 * resolves with an InterruptedCall. The signal of func aborts together with abortSignal, but this does not end the wait. The
 * timeout is in milliseconds of clockTime, counted from timeStart. Nothing interrupts func while it blocks the thread, so a
 * call that ends by itself can have taken longer
 */
// eslint-disable-next-line sonarjs/function-return-type -- A result that is no promise comes back as it is, so that a sync test stays sync
export function callWithTimeout<Result>(
  func: (abortSignal: IAbortSignalFast) => PromiseLikeOrValue<Result>,
  abortSignal: IAbortSignalFast,
  timeout: number,
  timeStart: number,
  clockTime: IClockTime,
): PromiseOrValue<Result | InterruptedCall> {
  const abortController = new AbortControllerFast()
  const signal = combineAbortSignals(abortSignal, abortController.signal)
  const promiseOrValue = func(signal)
  if (!isPromiseLike(promiseOrValue)) {
    return promiseOrValue
  }

  const promise = promiseLikeToPromise(promiseOrValue)
  // Timers drop the fraction of their time, and in Node.js they can fire up to 1 ms too early. So the time is rounded up
  // and gets 1 ms more
  const remainingTime = Math.ceil(timeStart + timeout - clockTime.value()) + 1
  return raceWithTimer(promise, remainingTime, clockTime, () => {
    const ended = raceWithTimer(promise, timeout, clockTime, EMPTY_FUNC).catch(
      (error: unknown) => {
        // With the reason of its signal, the call only says that the abort has ended it
        if (error !== signal.reason) {
          throw error
        }
      },
    )
    // The caller can come to `ended` after it has rejected, while Node.js ends the process if nobody handles the error
    ended.catch(EMPTY_FUNC)
    return new InterruptedCall(
      createTimeoutError(timeout),
      abortController,
      ended,
    )
  })
}

/**
 * Gives a promise that settles like the given one. But if this takes longer than so many milliseconds, it resolves with the
 * result of onTimeout
 */
function raceWithTimer<Result, TimeoutResult>(
  promise: Promise<Result>,
  time: number,
  clockTime: IClockTime,
  onTimeout: () => TimeoutResult,
): Promise<Result | TimeoutResult> {
  // This promise gives the result itself. With another promise before it, which told only whether the time was enough, async
  // tests took 7 to 20% more time
  return new Promise((resolve, reject) => {
    const timer: unknown = clockTime.setTimeout(
      () => {
        resolve(onTimeout())
      },
      // A timeout can be Infinity, which no timer takes
      Math.min(time, TIMEOUT_MAXIMUM),
    )
    promise.then(
      value => {
        clockTime.clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clockTime.clearTimeout(timer)
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- The call can throw a value of any type
        reject(error)
      },
    )
  })
}
