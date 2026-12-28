import {
  AbortControllerFast,
  type IAbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  ClockMock,
  delay,
  EMPTY_FUNC,
  type PromiseOrValue,
} from '@flemist/simple-utils'
import type { TestIterations } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from './getParallelLimit'
import { isLogEnabled, log } from './log'

// What the tests return. The numbers differ from each other, and from 1, which the run counts for a test that returns
// nothing. So a wrong count of the tests of one kind changes the sum of the run
const ITERATIONS_SYNC = 10
const ITERATIONS_ASYNC = 1000

type CallControllerCallOptions = {
  /** The signal that the library gives the test */
  abortSignal: IAbortSignalFast
  /** Called at the start of the test */
  start: () => void
  /** Called when the test ends by itself. The test returns what this function returns, and fails when it throws */
  end: (result: TestIterations) => TestIterations
  /** Called when the abort of the signal ends the test. The test then fails with the reason of the abort */
  interrupt: (reason: unknown) => void
}

/** Makes the tests of a run. Counts them, and how many of them run at the same time */
export class CallController {
  private _callCount = 0
  private _currentConcurrent = 0
  private _maxConcurrent = 0
  private readonly _testCase: TestCase
  private readonly _isParallel: boolean
  private readonly _abortController: IAbortControllerFast
  private readonly _clock: ClockMock

  constructor(testCase: TestCase) {
    this._testCase = testCase
    this._isParallel = getParallelLimit(testCase.runOptions.parallel) > 1
    this._abortController = new AbortControllerFast()
    this._clock = new ClockMock()
  }

  /**
   * Makes one test. An async test ends by itself after its duration, and an abortable one also at once when its signal
   * aborts
   */
  call(options: CallControllerCallOptions): PromiseOrValue<TestIterations> {
    const { abortSignal, start, end, interrupt } = options
    const { isAsync, isAbortable, testDurations } = this._testCase
    // Not the index of the test in the run, because the run never starts a test whose onStart throws
    const startIndex = this._callCount
    this._callCount++
    this._currentConcurrent++
    if (this._currentConcurrent > this._maxConcurrent) {
      this._maxConcurrent = this._currentConcurrent
    }

    start()

    const shouldBeAsync = isAsync ?? startIndex % 2 === 1
    const duration = testDurations[startIndex % testDurations.length]
    if (isLogEnabled()) {
      log('[test][CallController][call] the test starts', {
        startIndex,
        currentConcurrent: this._currentConcurrent,
        maxConcurrent: this._maxConcurrent,
        shouldBeAsync,
        duration,
      })
    }

    if (!shouldBeAsync) {
      // The test blocks the thread for its duration. In a parallel run it takes no time, because the clock would run the
      // timers of the other tests now, and a blocked thread runs none
      if (!this._isParallel) {
        this._clock.time.addValue(duration)
      }
      this._currentConcurrent--
      return end({ iterationsSync: ITERATIONS_SYNC, iterationsAsync: 0 })
    }

    let isInterrupted = false
    // After an abort, the library can go on before the promise of the test rejects. So interrupt is called during the abort
    const unsubscribe = isAbortable
      ? abortSignal.subscribe(reason => {
          isInterrupted = true
          this._currentConcurrent--
          interrupt(reason)
        })
      : EMPTY_FUNC
    return delay(duration, isAbortable ? abortSignal : null, this._clock).then(
      () => {
        // The abort can come between the end of the delay and this function
        if (isInterrupted) {
          throw abortSignal.reason
        }
        unsubscribe()
        this._currentConcurrent--
        return end({ iterationsSync: 0, iterationsAsync: ITERATIONS_ASYNC })
      },
    )
  }

  get callCount(): number {
    return this._callCount
  }

  get currentConcurrent(): number {
    return this._currentConcurrent
  }

  get maxConcurrent(): number {
    return this._maxConcurrent
  }

  /** The option abortSignal of the run */
  get abortSignal(): IAbortSignalFast {
    return this._abortController.signal
  }

  get clock(): ClockMock {
    return this._clock
  }

  /** Aborts the run from outside */
  abort(reason: unknown): void {
    this._abortController.abort(reason)
  }
}
