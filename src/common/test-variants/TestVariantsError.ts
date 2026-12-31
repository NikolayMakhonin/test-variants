import type { Obj } from '@flemist/simple-utils'
import { formatErrorVariant, LOG_PREFIX } from './log/format'
import type {
  ArgsWithSeed,
  TestErrorEvent,
  TestVariantsLogFormat,
} from './types'

/** An error that came after that of a failed test */
export type LaterError = {
  /** Where it came from, such as `error in onEnd` */
  text: string
  error: unknown
}

type VariantErrorInfo<Args extends Obj> = TestErrorEvent<Args> & {
  /** In the order in which they came */
  laterErrors?: null | readonly LaterError[]
}

/**
 * The error with which a run rejects when a test has failed. With dontThrowIfError, the run gives it as `bestError`
 * instead. Its message is that of the error of the test, and then the args and the index of this test, as the log shows
 * them. So a report that keeps the errors without the log still tells which variant has failed. The error of the test is
 * the `cause`, and the stack has the frames of this cause, so it leads to the place where the test has failed
 */
export class TestVariantsError<Args extends Obj = Obj> extends Error {
  override readonly name = 'TestVariantsError'
  /** The args of the failed test, with its seed */
  readonly args: ArgsWithSeed<Args>
  /** How many tests had started before the failed one. The tests of saved variants count here */
  readonly tests: number
  /**
   * The errors that came after that of the test: of the save of its variant, of onEnd, of onError, of a message in the log,
   * of a subscriber of its signal, or of a function that has ended the search for a better error, such as a template
   * function or onModeChange. The message tells of each of them in a line at its end. Mostly there are none
   */
  readonly laterErrors: readonly unknown[]

  /** `format` gives the text of the args, and that of a thrown value that is no Error */
  constructor(info: VariantErrorInfo<Args>, format: TestVariantsLogFormat) {
    super(formatMessage(info, format), { cause: info.error })
    this.args = info.args
    this.tests = info.tests
    this.laterErrors = (info.laterErrors ?? []).map(o => o.error)
    // A report shows by the stack of an error where it comes from. The own frames lead into the code of the library that has
    // created this error, so it takes those of the error of the test, if this one has them
    const { cause, stack } = this
    if (stack) {
      this.stack = getStackWithFramesOf(
        cause instanceof Error ? cause.stack : null,
        stack,
        this.name,
        this.message,
      )
    }
  }
}

function formatMessage<Args extends Obj>(
  { error, args, tests, laterErrors }: VariantErrorInfo<Args>,
  format: TestVariantsLogFormat,
): string {
  // A test or a callback can throw any value
  function formatThrown(value: unknown): string {
    return value instanceof Error ? value.message : format(value)
  }

  const variantText = formatErrorVariant(args, tests, format)
  let message = `${formatThrown(error)}\n${LOG_PREFIX} ${variantText}`
  for (const laterError of laterErrors ?? []) {
    message += `\n${LOG_PREFIX} ${laterError.text}: ${formatThrown(laterError.error)}`
  }
  return message
}

/**
 * Gives the stack for an error with this name and this message, whose own stack is `stack`: the name and the message, and
 * then the frames of causeStack in place of its own ones. The own frames stay if causeStack is missing, empty, or without
 * frames
 */
export function getStackWithFramesOf(
  causeStack: null | undefined | string,
  stack: string,
  name: string,
  message: string,
): string {
  const nameAndMessage = `${name}: ${message}`
  const causeText = causeStack ?? ''
  const messageStart = stack.indexOf(message)
  // V8 begins a stack with the name and the message of its error, and Firefox and Safari give the frames alone. The new
  // stack begins with them in each engine, because a report can keep the stack of an error and not its message, as the
  // JSON reporter of vitest does
  if (messageStart < 0) {
    return `${nameAndMessage}\n${causeText || stack}`
  }
  const framesStart = causeText.indexOf(FRAME_PREFIX_V8)
  const frames =
    framesStart < 0
      ? stack.substring(messageStart + message.length)
      : causeText.substring(framesStart)
  return nameAndMessage + frames
}

/** V8 writes this before each frame of a stack */
const FRAME_PREFIX_V8 = '\n    at '
