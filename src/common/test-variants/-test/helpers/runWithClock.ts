import {
  type ClockMock,
  isPromiseLike,
  waitClockTimeMock,
} from '@flemist/simple-utils'
import { TestError } from './TestError'

export type AwaitResult<T> = {
  result: T | null
  caughtError: TestError | null
}

export async function runWithClock<T>(
  clock: ClockMock,
  func: () => T | Promise<T>,
): Promise<AwaitResult<T>> {
  let result: T | null = null
  let caughtError: TestError | null = null
  try {
    const resultPromise = func()
    if (isPromiseLike(resultPromise)) {
      result = await waitClockTimeMock(clock.time, resultPromise)
    } else {
      result = resultPromise
    }
  } catch (err) {
    if (!(err instanceof TestError)) {
      throw err
    }
    caughtError = err
  }
  return { result, caughtError }
}
