import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import { type ClockMock, formatAny, TimeoutError } from '@flemist/simple-utils'
import type { TestStartEvent, TestVariantsTestOptions } from '../../types'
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
   * Call at the start of a test, with what it gets from the run. isRunInterrupted says whether an abort or an error has
   * ended the run before
   */
  onTestStart(
    { args, tests }: TestStartEvent<TestArgs>,
    testOptions: TestVariantsTestOptions,
    isRunInterrupted: boolean,
  ): void {
    const { abortSignal, clock } = testOptions
    if (clock !== this.#clock) {
      throw new Error(
        `[test][TestOptionsInvariant] the test gets another clock than the option clock of the run`,
      )
    }
    // A parallel run can end while the test waits for the promise of its onStart, and then the test still starts
    if (abortSignal.aborted && !isRunInterrupted) {
      throw new Error(
        `[test][TestOptionsInvariant] the signal of the test ${tests} has aborted before its start, with the reason ${formatAny(abortSignal.reason)}`,
      )
    }

    const { timeout } = this.#runOptions
    this.#calls.set(tests, {
      abortSignal,
      timeStart: this.#clock.time.value(),
      timeout: typeof timeout === 'function' ? timeout(args) : timeout,
    })
  }

  /**
   * Call at the end of a test. isAsync says whether it is an async one. timeInterrupted says when an abort or an error has
   * ended the run, if there was one. Returns what the run should make of the end of the test
   */
  onTestEnd(
    tests: number,
    isAsync: boolean,
    timeInterrupted: number | null,
  ): TestEnd {
    const { abortSignal, timeStart, timeout } = this.#calls.get(tests)!
    const { aborted } = abortSignal
    const time = this.#clock.time.value()
    // The run handles an abort or an error before the clock moves
    if (!aborted && timeInterrupted != null && time > timeInterrupted) {
      throw new Error(
        `[test][TestOptionsInvariant] the signal of the test ${tests} has not aborted ${time - timeInterrupted} ms after an abort or an error has ended the run`,
      )
    }
    const duration = time - timeStart
    if (timeout == null || duration <= timeout) {
      return { timeoutError: null, isRunAborted: aborted }
    }
    // A sync test blocks the thread until its end, so nothing can interrupt it
    if (isAsync && !aborted && duration > timeout + TIMEOUT_DELAY) {
      throw new Error(
        `[test][TestOptionsInvariant] the signal of the test ${tests} has not aborted in ${duration} ms; expected: an abort by the timeout of ${timeout} ms`,
      )
    }
    return {
      timeoutError: new TimeoutError(
        `[test-variants] test timeout ${timeout}ms exceeded`,
      ),
      // The TimeoutError can also be that of another test, which has ended a parallel run. Then onError may or may not get
      // the error of this test, and CallbacksInvariant accepts both
      isRunAborted: aborted && !(abortSignal.reason instanceof TimeoutError),
    }
  }

  /** Call after the end of the run. Nothing that the run or a test has started should go on then */
  onRunEnd(): void {
    this.#calls.forEach(({ abortSignal }, tests) => {
      if (!abortSignal.aborted) {
        throw new Error(
          `[test][TestOptionsInvariant] the signal of the test ${tests} has not aborted by the end of the run`,
        )
      }
    })
    // With clockReal, a timer that is left would keep a Node.js process alive
    const { queueSize } = this.#clock.time
    if (queueSize > 0) {
      throw new Error(
        `[test][TestOptionsInvariant] ${queueSize} timers still wait on the clock after the end of the run`,
      )
    }
  }
}
