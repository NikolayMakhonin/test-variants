import {
  AbortControllerFast,
  type IAbortControllerFast,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import { ClockMock, delay, type PromiseOrValue } from '@flemist/simple-utils'
import type { TestIterations } from '../../types'
import type { TestCase } from '../generators/generateTestCase'
import { getParallelLimit } from './getParallelLimit'
import { isLogEnabled, log } from './log'

// What the tests return. The numbers differ from each other, and from 1, which the run counts for a test that returns
// nothing. So a wrong count of the tests of one kind changes the sum of the run
const ITERATIONS_SYNC = 10
const ITERATIONS_ASYNC = 1000

/**
 * The time of the clock at the start of a run, in milliseconds. It is longer than any limit, timeout, or interval of the
 * generators, so a run that takes the time of the clock for its own duration ends or reports too early
 */
const TIME_START = 10_000

type CallControllerCallOptions = {
  /** The signal that the library gives the test */
  abortSignal: IAbortSignalFast
  /** Called at the start of the test. isAsync says whether it will be an async one */
  start: (isAsync: boolean) => void
  /** Called when the test ends by itself. The test returns what this function returns, and fails when it throws */
  end: (result: TestIterations) => TestIterations
  /**
   * Called when the signal aborts while an async test runs. An abortable test ends at this moment, and fails with the reason
   * of the abort. The others go on
   */
  abort: (reason: unknown) => void
}

/** Makes the tests of a run. Counts them, and how many of them run at the same time */
export class CallController {
  #callCount = 0
  #currentConcurrent = 0
  readonly #testCase: TestCase
  readonly #isParallel: boolean
  readonly #abortController: IAbortControllerFast
  readonly #clock: ClockMock

  constructor(testCase: TestCase) {
    this.#testCase = testCase
    this.#isParallel = getParallelLimit(testCase.runOptions.parallel) > 1
    this.#abortController = new AbortControllerFast()
    this.#clock = new ClockMock()
    this.#clock.time.addValue(TIME_START)
  }

  /**
   * Makes one test. An async test ends by itself after its duration, and an abortable one also at once when its signal
   * aborts
   */
  call(options: CallControllerCallOptions): PromiseOrValue<TestIterations> {
    const { abortSignal, start, end, abort } = options
    const { isAsync, isAbortable, testDurations } = this.#testCase
    // Not the index of the test in the run, because the run never starts a test whose onStart throws
    const startIndex = this.#callCount
    this.#callCount++
    this.#currentConcurrent++
    const shouldBeAsync = isAsync ?? startIndex % 2 === 1

    start(shouldBeAsync)

    const duration = testDurations[startIndex % testDurations.length]
    if (isLogEnabled()) {
      log('[test][CallController][call] the test starts', {
        startIndex,
        currentConcurrent: this.#currentConcurrent,
        shouldBeAsync,
        duration,
      })
    }

    if (!shouldBeAsync) {
      // The test blocks the thread for its duration. In a parallel run it takes no time, because the clock would run the
      // timers of the other tests now, and a blocked thread runs none
      if (!this.#isParallel) {
        this.#clock.time.addValue(duration)
      }
      this.#currentConcurrent--
      return end({ iterationsSync: ITERATIONS_SYNC, iterationsAsync: 0 })
    }

    let isInterrupted = false
    // After an abort, the library can go on before the promise of the test rejects. So the option abort is called during it
    const unsubscribe = abortSignal.subscribe(reason => {
      if (isAbortable) {
        isInterrupted = true
        this.#currentConcurrent--
      }
      abort(reason)
    })
    return delay(duration, isAbortable ? abortSignal : null, this.#clock).then(
      () => {
        // The abort can come between the end of the delay and this function
        if (isInterrupted) {
          throw abortSignal.reason
        }
        unsubscribe()
        this.#currentConcurrent--
        return end({ iterationsSync: 0, iterationsAsync: ITERATIONS_ASYNC })
      },
    )
  }

  get currentConcurrent(): number {
    return this.#currentConcurrent
  }

  /** The option abortSignal of the run */
  get abortSignal(): IAbortSignalFast {
    return this.#abortController.signal
  }

  get clock(): ClockMock {
    return this.#clock
  }

  /** Aborts the run from outside */
  abort(reason: unknown): void {
    this.#abortController.abort(reason)
  }
}
