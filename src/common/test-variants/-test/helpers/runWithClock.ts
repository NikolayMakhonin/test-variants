import {
  type ClockMock,
  isPromiseLike,
  type PromiseOrValue,
  promiseToAbortable,
  waitClockTimeMock,
  withTimeout,
} from '@flemist/simple-utils'

// About twice the time of the longest run that the generators can make, in the slowest browser. A step took 4.7 ms in
// WebKit, and STEPS_MAX of RunModel allows 20000 steps
const RUN_TIMEOUT = 3 * 60 * 1000

export type RunWithClockResult<T> = {
  result: T | null
  caughtError: unknown
}

/**
 * Runs the function to its end, and moves the clock from one timer to the next meanwhile. Gives its result or its error,
 * and a TimeoutError when the function waits forever
 */
export async function runWithClock<T>(
  clock: ClockMock,
  func: () => PromiseOrValue<T>,
): Promise<RunWithClockResult<T>> {
  try {
    const result = await withTimeout(
      abortSignal => {
        const promiseOrResult = func()
        return isPromiseLike(promiseOrResult)
          ? waitClockTimeMock(
              clock.time,
              promiseToAbortable(abortSignal, promiseOrResult),
            )
          : promiseOrResult
      },
      { timeout: RUN_TIMEOUT },
    )
    return { result, caughtError: null }
  } catch (err) {
    return { result: null, caughtError: err }
  }
}
