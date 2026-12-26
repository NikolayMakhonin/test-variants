import type { TimeControllerMock } from '@flemist/time-controller'
import { isPromiseLike, waitMicrotasks } from '@flemist/simple-utils'
import { TestError } from './TestError'

export type AwaitResult<T> = {
  result: T | null
  caughtError: TestError | null
}

export async function runWithTimeController<T>(
  timeController: TimeControllerMock,
  func: () => T | Promise<T>,
): Promise<AwaitResult<T>> {
  let result: T | null = null
  let caughtError: TestError | null = null
  try {
    const resultPromise = func()
    if (isPromiseLike(resultPromise)) {
      result = await waitTimeControllerMock(timeController, resultPromise)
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

/** Moves the time from one timer to the next until the promise settles, without waiting for real time */
async function waitTimeControllerMock<T>(
  timeController: TimeControllerMock,
  promise: Promise<T>,
): Promise<T> {
  let isSettled = false
  function onSettled() {
    isSettled = true
  }
  promise.then(onSettled, onSettled)

  while (true) {
    await waitMicrotasks()
    if (isSettled) {
      return promise
    }
    const nextTime = timeController.nextQueuedTime
    if (nextTime != null) {
      timeController.setTime(nextTime)
    }
  }
}
