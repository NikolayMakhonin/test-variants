import {
  type ClockMock,
  isPromiseLike,
  type PromiseOrValue,
  waitClockTimeMock,
} from '@flemist/simple-utils'

export type RunWithClockResult<T> = {
  result: T | null
  caughtError: unknown
}

/** Runs the function to its end, and moves the clock from one timer to the next meanwhile. Gives its result or its error */
export async function runWithClock<T>(
  clock: ClockMock,
  func: () => PromiseOrValue<T>,
): Promise<RunWithClockResult<T>> {
  try {
    const promiseOrResult = func()
    const result = isPromiseLike(promiseOrResult)
      ? await waitClockTimeMock(clock.time, promiseOrResult)
      : promiseOrResult
    return { result, caughtError: null }
  } catch (err) {
    return { result: null, caughtError: err }
  }
}
