import type { Obj, PromiseLikeOrValue } from '@flemist/simple-utils'
import { formatLogValue } from '../log/resolveLogOptions'
import type { RunLogger } from '../log/RunLogger'
import { type LaterError, TestVariantsError } from '../TestVariantsError'
import type { ArgsWithSeed, TestStartEvent } from '../types'
import type { InterruptedCall } from './callWithTimeout'

/** The text of a later error that a message of the log has thrown */
const ERROR_IN_LOG = 'error in log'

/** A callback that has thrown an error, and the event that it has got */
export type FailedCallback<Args extends Obj> = {
  name: 'onStart' | 'onEnd'
  event: TestStartEvent<Args>
}

type FailedTestInfo<Args extends Obj> = Pick<
  FailedTest<Args>,
  'error' | 'args' | 'testIndex' | 'isReported'
> & {
  failedCallback?: null | FailedCallback<Args>
  interruptedCall?: null | InterruptedCall
}

/**
 * The failure of a test. After its error, the run still has work to do for this test, such as the save of its variant, and
 * this work can fail too. Such a later error is logged and kept here, so that it does not take the place of the first one
 */
export class FailedTest<Args extends Obj> {
  readonly error: unknown
  readonly args: ArgsWithSeed<Args>
  readonly testIndex: number
  /**
   * Whether the error counts as one of the variant. It does not if the run has been aborted before, because the abort can
   * have caused it, or if the test has only repeated a failed one for a user in the debugger
   */
  readonly isReported: boolean
  /** Null if the test itself has failed, and not a callback before or after it */
  readonly failedCallback: FailedCallback<Args> | null
  /** The call of the test if its timeout has interrupted it, because it can still run */
  readonly interruptedCall: InterruptedCall | null
  /** In the order in which they have come */
  readonly laterErrors: LaterError[] = []
  readonly #runLogger: Pick<RunLogger, 'logError' | 'format'>

  constructor(
    runLogger: Pick<RunLogger, 'logError' | 'format'>,
    info: FailedTestInfo<Args>,
  ) {
    this.#runLogger = runLogger
    this.error = info.error
    this.args = info.args
    this.testIndex = info.testIndex
    this.isReported = info.isReported
    this.failedCallback = info.failedCallback ?? null
    this.interruptedCall = info.interruptedCall ?? null
  }

  /** Calls func, which writes a message into the log. If a function of the user throws there, its error is a later one */
  log(func: () => void): void {
    try {
      func()
    } catch (error) {
      this.logErrorOfLog(error)
    }
  }

  /** Like logError, for an error that a message of the log has thrown */
  logErrorOfLog(error: unknown): void {
    this.logError(ERROR_IN_LOG, { testIndex: this.testIndex }, error)
  }

  /**
   * Calls func, which does a part of the work for this test, and gives its result. An error of func goes to logError, with
   * the text and the value, and the result is then undefined
   */
  async catchLaterError<Result>(
    text: string,
    value: unknown,
    func: () => PromiseLikeOrValue<Result>,
  ): Promise<Result | undefined> {
    try {
      return await func()
    } catch (error) {
      this.logError(text, value, error)
      return undefined
    }
  }

  /**
   * Like logError of RunLogger, but also keeps the error as a later one, and that of the log if the message fails. If the
   * error of the test is not reported, the run does not show the later errors either, so an error of the log is thrown then
   */
  logError(text: string, value: unknown, error: unknown): void {
    this.laterErrors.push({ text, error })
    try {
      this.#runLogger.logError(text, value, error)
    } catch (errorOfLog) {
      if (!this.isReported) {
        throw errorOfLog
      }
      // If the given error comes from the log, this one says the same
      if (text !== ERROR_IN_LOG) {
        this.laterErrors.push({ text: ERROR_IN_LOG, error: errorOfLog })
      }
    }
  }

  /** Creates the error with which the run rejects for this test. It has the later errors that have come until now */
  createError(): TestVariantsError<Args> {
    try {
      return new TestVariantsError(this, this.#runLogger.format)
    } catch (error) {
      // The option format is a function of the user, so it can throw. The error then has its texts in the default format
      this.laterErrors.push({ text: ERROR_IN_LOG, error })
      return new TestVariantsError(this, formatLogValue)
    }
  }

  /**
   * Creates the error with which the run rejects if the given one has ended it. This can be that of the test. If it is another
   * one, it has come after the test has failed, so it is among the later errors
   */
  createErrorAfter(error: unknown): TestVariantsError<Args> {
    // Mostly, logError has got such an error already. It has not if a message of the log at the start of the modes has thrown
    // it, or if another test had the best error when it came
    if (
      error !== this.error &&
      !this.laterErrors.some(o => o.error === error)
    ) {
      this.laterErrors.push({ text: 'error that has ended the run', error })
    }
    return this.createError()
  }
}
