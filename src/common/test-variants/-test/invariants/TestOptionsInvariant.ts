import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import { type ClockMock, formatAny, TimeoutError } from '@flemist/simple-utils'
import type {
  TestErrorEvent,
  TestStartEvent,
  TestVariantsTestOptions,
} from '../../types'
import type { RunOptions, TestArgs } from '../types'

// How many milliseconds after its timeout a test is interrupted, because a test that takes exactly its timeout should pass
const TIMEOUT_DELAY = 1

type TestCall = {
  abortSignal: IAbortSignalFast
  timeStart: number
  /** The option timeout of the run, for the args of this test */
  timeout: null | undefined | number
}

/** What the run should make of the end of a test */
type TestEnd = {
  /** The error that the run should make for a test that has passed too late. null when it ended within its timeout */
  timeoutError: TimeoutError | null
  /**
   * Whether the timeout has failed the test before this end, so its own error comes too late. After an abort of the run, the
   * signal of the test does not show this, because it has aborted already
   */
  isInterrupted: boolean
  /** Whether the run was aborted before this end */
  isRunAborted: boolean
}

/**
 * Checks what each test gets from the run: the clock of the run, and a signal, which should abort when the test runs longer
 * than its timeout, and at the latest at the end of the run
 */
export class TestOptionsInvariant {
  readonly #runOptions: RunOptions
  readonly #clock: ClockMock
  /** What each test has got, by the index of the test */
  readonly #calls = new Map<number, TestCall>()

  constructor(runOptions: RunOptions, clock: ClockMock) {
    this.#runOptions = runOptions
    this.#clock = clock
  }

  /**
   * Call at the start of a test, with what it gets from the run. isAsync says whether it is an async one, and isRepeat
   * whether it repeats a failed one for the user in the debugger, which has no timeout. Returns the moment after which the
   * run no longer waits for the end of the test, or null if there is none. When the timeout has interrupted a test, the run
   * waits for as long as the timeout once more
   */
  onTestStart(
    { args, testIndex }: TestStartEvent<TestArgs>,
    testOptions: TestVariantsTestOptions,
    isAsync: boolean,
    isRepeat: boolean,
  ): number | null {
    const { abortSignal, clock } = testOptions
    if (clock !== this.#clock) {
      throw new Error(
        `[test][TestOptionsInvariant] the test gets another clock than the option clock of the run`,
      )
    }
    if (abortSignal.aborted) {
      throw new Error(
        `[test][TestOptionsInvariant] the signal of the test ${testIndex} has aborted before its start, with the reason ${formatAny(abortSignal.reason)}`,
      )
    }

    const timeoutOption = isRepeat ? null : this.#runOptions.timeout
    const timeStart = this.#clock.time.value()
    const timeout =
      typeof timeoutOption === 'function' ? timeoutOption(args) : timeoutOption
    this.#calls.set(testIndex, { abortSignal, timeStart, timeout })
    // Nothing can interrupt a sync test
    return isAsync && timeout
      ? timeStart + timeout + TIMEOUT_DELAY + timeout
      : null
  }

  /** Call when the signal of an async test aborts, while no abort of the run has caused it. So this is its timeout */
  onTimeout({ testIndex, error }: TestErrorEvent<TestArgs>): void {
    const { timeStart, timeout } = this.#calls.get(testIndex)!
    const duration = this.#clock.time.value() - timeStart
    if (
      !(error instanceof TimeoutError) ||
      timeout == null ||
      duration !== timeout + TIMEOUT_DELAY
    ) {
      throw new Error(
        `[test][TestOptionsInvariant] the signal of the test ${testIndex} aborts after ${duration} ms, with the reason ${formatAny(error)}; expected: only an abort by its timeout of ${timeout} ms, ${TIMEOUT_DELAY} ms after it`,
      )
    }
  }

  /**
   * Call at the end of a test. isAsync says whether it is an async one. hasRunAborted says whether the run has aborted the
   * signals of its tests, or null if this is unknown. isAbortReason tells whether the run can have done so with a given
   * reason. Returns what the run should make of the end of the test
   */
  onTestEnd(
    testIndex: number,
    isAsync: boolean,
    hasRunAborted: boolean | null,
    isAbortReason: (reason: unknown) => boolean,
  ): TestEnd {
    const { abortSignal, timeStart, timeout } = this.#calls.get(testIndex)!
    const { aborted } = abortSignal
    const isRunAborted = aborted && isAbortReason(abortSignal.reason)
    const duration = this.#clock.time.value() - timeStart
    const isTooLate = timeout != null && duration > timeout
    // A sync test blocks the thread until its end, so nothing can interrupt it
    const isInterrupted =
      isTooLate && isAsync && duration > timeout + TIMEOUT_DELAY
    const isSignalRight = aborted
      ? isRunAborted || isTooLate
      : !hasRunAborted && !isInterrupted
    if (!isSignalRight) {
      throw new Error(
        `[test][TestOptionsInvariant] at the end of the test ${testIndex}, after ${duration} ms, its signal has aborted: ${aborted}, with the reason ${formatAny(abortSignal.reason)}; expected: an abort only by an abort or an error that has ended the run, which has come: ${hasRunAborted}, or by the timeout of ${timeout} ms`,
      )
    }
    return {
      timeoutError: isTooLate
        ? new TimeoutError(`[test-variants] test timeout ${timeout}ms exceeded`)
        : null,
      isInterrupted,
      isRunAborted,
    }
  }

  /**
   * Call after the end of the run. Nothing that the run or a test has started should go on then, but the tests that the run
   * has given up. leftTestsCount is their count, and each of them still waits for its timer
   */
  onRunEnd(leftTestsCount: number): void {
    this.#calls.forEach(({ abortSignal }, testIndex) => {
      if (!abortSignal.aborted) {
        throw new Error(
          `[test][TestOptionsInvariant] the signal of the test ${testIndex} has not aborted by the end of the run`,
        )
      }
    })
    // With clockReal, a timer that is left would keep a Node.js process alive
    const { queueSize } = this.#clock.time
    if (queueSize !== leftTestsCount) {
      throw new Error(
        `[test][TestOptionsInvariant] ${queueSize} timers still wait on the clock after the end of the run; expected: ${leftTestsCount}, those of the tests that the run has given up`,
      )
    }
  }
}
