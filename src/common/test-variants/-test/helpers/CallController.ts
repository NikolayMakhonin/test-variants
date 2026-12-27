import {
  AbortControllerFast,
  type IAbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import { ClockMock, delay, type PromiseOrValue } from '@flemist/simple-utils'
import type { TestFuncResult } from '../../run/types'
import { ITERATIONS_ASYNC, ITERATIONS_SYNC } from '../constants'
import { isLogEnabled } from '../log'
import { log } from './log'

/** Makes the tests of a run. Counts them, their iterations, and how many of them run at the same time */
export class CallController {
  private _callCount = 0
  private _iterations = 0
  private _currentConcurrent = 0
  private _maxConcurrent = 0
  /** Whether the tests are async. With null, every second one is */
  private readonly _isAsync: boolean | null
  /** How long each async test takes, in milliseconds of the clock. With 0, it ends in a microtask */
  private readonly _testDuration: number
  private readonly _abortController: IAbortControllerFast
  private readonly _clock: ClockMock

  constructor(isAsync: boolean | null, testDuration: number) {
    this._isAsync = isAsync
    this._testDuration = testDuration
    this._abortController = new AbortControllerFast()
    this._clock = new ClockMock()
  }

  /**
   * Makes one test, and calls the functions at its start and at its end, the second one with what the test returns. The
   * test fails when one of them throws
   */
  call(
    start: () => void,
    end: (result: TestFuncResult) => void,
  ): PromiseOrValue<TestFuncResult> {
    this._callCount++
    this._currentConcurrent++
    if (this._currentConcurrent > this._maxConcurrent) {
      this._maxConcurrent = this._currentConcurrent
    }

    start()

    const shouldBeAsync = this._isAsync ?? this._callCount % 2 === 0

    if (isLogEnabled()) {
      log('[test][CallController][call] the test starts', {
        callCount: this._callCount,
        currentConcurrent: this._currentConcurrent,
        maxConcurrent: this._maxConcurrent,
        shouldBeAsync,
      })
    }

    const complete = (): TestFuncResult => {
      this._currentConcurrent--
      const result = shouldBeAsync
        ? { iterationsSync: 0, iterationsAsync: ITERATIONS_ASYNC }
        : { iterationsSync: ITERATIONS_SYNC, iterationsAsync: 0 }
      end(result)
      this._iterations += result.iterationsSync + result.iterationsAsync
      return result
    }

    if (shouldBeAsync) {
      if (this._testDuration > 0) {
        return delay(
          this._testDuration,
          this._abortController.signal,
          this._clock,
        ).then(complete)
      }
      return Promise.resolve().then(complete)
    }

    return complete()
  }

  get callCount(): number {
    return this._callCount
  }

  /** The sum of the iterations that the tests have returned */
  get iterations(): number {
    return this._iterations
  }

  get currentConcurrent(): number {
    return this._currentConcurrent
  }

  get maxConcurrent(): number {
    return this._maxConcurrent
  }

  get abortSignal(): IAbortSignalFast {
    return this._abortController.signal
  }

  get clock(): ClockMock {
    return this._clock
  }

  /** Aborts the run, and the delay of every test that still runs */
  abort(error: unknown): void {
    this._abortController.abort(error)
  }
}
