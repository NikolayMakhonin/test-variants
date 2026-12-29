import {
  type ClockMock,
  isPromiseLike,
  type PromiseOrValue,
  promiseToAbortable,
  waitClockTimeMock,
  withTimeout,
} from '@flemist/simple-utils'

// 1.3 times as long as the longest run can take in the slowest browser. It has about 4000 tests and turns of modes, each of
// which can take up to 34 ms in WebKit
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
