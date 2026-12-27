import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import { type ClockMock, formatAny } from '@flemist/simple-utils'
import {
  type TestVariantsRunOptions,
  type TestVariantsState,
  TimeoutError,
} from '../../types'
import { TIMEOUT_DELAY_MAX } from '../constants'
import { getParallelLimit } from '../helpers/getParallelLimit'
import type { TestArgs } from '../types'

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
export class CallOptionsInvariant {
  private readonly _runOptions: TestVariantsRunOptions<TestArgs>
  private readonly _clock: ClockMock
  private readonly _isParallel: boolean
  /** What each test has got, by the index of the test */
  private readonly _calls: TestCall[] = []

  constructor(runOptions: TestVariantsRunOptions<TestArgs>, clock: ClockMock) {
    this._runOptions = runOptions
    this._clock = clock
    this._isParallel = getParallelLimit(runOptions.parallel) > 1
  }

  /** Call at the start of a test, with what it gets from the run */
  onTestStart(args: TestArgs, callOptions: TestVariantsState): void {
    const { abortSignal, clock } = callOptions
    if (clock !== this._clock) {
      throw new Error(
        `[test][CallOptionsInvariant] the test gets another clock than the option clock of the run`,
      )
    }
    // In a parallel run, another test can end the run while this one waits for the promise of its onStart
    const canAbortBefore = this._isParallel && this._calls.length > 0
    if (abortSignal.aborted && !canAbortBefore) {
      throw new Error(
        `[test][CallOptionsInvariant] the signal of the test ${this._calls.length} has aborted before its start, with the reason ${formatAny(abortSignal.reason)}`,
      )
    }

    const { timeout } = this._runOptions
    this._calls.push({
      abortSignal,
      timeStart: this._clock.time.value(),
      timeout: typeof timeout === 'function' ? timeout(args) : timeout,
    })
  }

  /** Call at the end of a test. Returns what the run should make of this end */
  onTestEnd(tests: number): TestEnd {
    const { abortSignal, timeStart, timeout } = this._calls[tests]
    const { aborted } = abortSignal
    const duration = this._clock.time.value() - timeStart
    if (timeout == null || duration <= timeout) {
      return { timeoutError: null, isRunAborted: aborted }
    }
    if (!aborted && duration > timeout + TIMEOUT_DELAY_MAX) {
      throw new Error(
        `[test][CallOptionsInvariant] the signal of the test ${tests} has not aborted in ${duration} ms; expected: an abort by the timeout of ${timeout} ms`,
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
  validateFinal(): void {
    const tests = this._calls.findIndex(o => !o.abortSignal.aborted)
    if (tests >= 0) {
      throw new Error(
        `[test][CallOptionsInvariant] the signal of the test ${tests} has not aborted by the end of the run`,
      )
    }
    // With clockReal, a timer that is left would keep a Node.js process alive
    const { queueSize } = this._clock.time
    if (queueSize > 0) {
      throw new Error(
        `[test][CallOptionsInvariant] ${queueSize} timers still wait on the clock after the end of the run`,
      )
    }
  }
}
