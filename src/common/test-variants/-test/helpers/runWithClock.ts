import {
  type ClockMock,
  isPromiseLike,
  type PromiseOrValue,
  promiseToAbortable,
  waitClockTimeMock,
  withTimeout,
} from '@flemist/simple-utils'

// 1.5 times as long as the longest run can take in the slowest browser. The clock then waits about 3600 times, for the
// tests, the callbacks around them, and those of the turns of the modes, and each wait can take up to 34 ms in WebKit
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
