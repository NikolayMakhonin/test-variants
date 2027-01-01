import { describe, expect, it } from 'vitest'
import { getStackWithFramesOf, TestVariantsError } from './TestVariantsError'

describe('TestVariantsError', () => {
  it('has the message of the error of the test, and then the args and the index of the test as the log shows them', () => {
    const cause = new Error('error of the test')
    const args = { a: 1, seed: 2 }
    const error = new TestVariantsError(
      { error: cause, args, testIndex: 5 },
      format,
    )
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('TestVariantsError')
    expect(error.message).toBe(
      'error of the test\n[test-variants] error variant: {"a":1,"seed":2}\ntest index: 5',
    )
    expect(error.cause).toBe(cause)
    expect(error.args).toBe(args)
    expect(error.testIndex).toBe(5)
    expect(error.laterErrors).toEqual([])
  })

  it('tells of each later error in a line at the end of its message, and has them as laterErrors', () => {
    const laterErrors = [new Error('the page is closed'), { code: 1 }]
    const error = new TestVariantsError(
      {
        error: new Error('error of the test'),
        args: { a: 1 },
        testIndex: 5,
        laterErrors: [
          { text: 'error in onEnd', error: laterErrors[0] },
          { text: 'error in onError', error: laterErrors[1] },
        ],
      },
      format,
    )
    expect(error.message).toBe(
      'error of the test\n[test-variants] error variant: {"a":1}\ntest index: 5\n[test-variants] error in onEnd: the page is closed\n[test-variants] error in onError: {"code":1}',
    )
    expect(error.laterErrors).toEqual(laterErrors)
  })

  it('takes the text of a thrown value that is no Error from format', () => {
    const variantText =
      '\n[test-variants] error variant: {"a":1}\ntest index: 5'
    for (const [thrown, text] of [
      ['text', '"text"'],
      [{ code: 1 }, '{"code":1}'],
      [null, 'null'],
      [undefined, 'undefined'],
    ] as const) {
      const error = createVariantError(thrown)
      expect(error.message).toBe(`${text}${variantText}`)
      expect(error.cause).toBe(thrown)
    }
  })

  it('has a stack of its name and its message, and then of the stack frames of the error of the test in place of its own ones', () => {
    const cause = failInTest('error of the test')
    const causeStack = cause.stack!
    const error = createVariantError(cause)
    const frames = IS_MESSAGE_IN_STACK
      ? causeStack.substring('Error: error of the test'.length)
      : `\n${causeStack}`
    expect(error.stack).toBe(`TestVariantsError: ${error.message}${frames}`)
    expect(error.stack).toContain('failInTest')
    expect(error.stack).not.toContain('createVariantError')
  })

  it('begins its stack with its name and its message, and keeps its own stack frames, if the error of the test has no stack', () => {
    const withoutStack = new Error('error of the test')
    withoutStack.stack = undefined
    for (const thrown of ['text', withoutStack]) {
      const { stack, message } = createVariantError(thrown)
      expect(stack?.startsWith(`TestVariantsError: ${message}\n`)).toBe(true)
      expect(stack).toContain('createVariantError')
    }
  })

  it('has its whole message in the stack also if the message holds the text that V8 writes before a frame', () => {
    const error = createVariantError(failInTest('line 1\n    at line 2'))
    expect(error.stack).toContain(`TestVariantsError: ${error.message}\n`)
    expect(error.stack).toContain('failInTest')
  })
})

describe('getStackWithFramesOf', () => {
  const NAME = 'TestVariantsError'
  const MESSAGE = 'message\nof the error'

  function test(
    causeStack: null | undefined | string,
    stack: string,
    expected: string,
  ): void {
    expect(getStackWithFramesOf(causeStack, stack, NAME, MESSAGE)).toBe(
      expected,
    )
  }

  it('stacks of V8, which begin with the name and the message: the frames of the cause take the place of the own ones', () => {
    // The own stack can have another name than the error has now
    const stack = `Error: ${MESSAGE}\n    at create (library.js:5:6)`
    test(
      'Error: cause\n    at failInTest (test.js:1:2)\n    at run (run.js:3:4)',
      stack,
      `${NAME}: ${MESSAGE}\n    at failInTest (test.js:1:2)\n    at run (run.js:3:4)`,
    )
    // V8 gives an error without a name and a message a stack that begins with a frame
    test(
      '\n    at failInTest (test.js:1:2)',
      stack,
      `${NAME}: ${MESSAGE}\n    at failInTest (test.js:1:2)`,
    )
    // The own frames stay if the stack of the cause has no frames, as V8 gives it with Error.stackTraceLimit 0, or if it is
    // empty or missing
    const stackWithOwnFrames = `${NAME}: ${MESSAGE}\n    at create (library.js:5:6)`
    for (const causeStack of ['Error: cause', '', null, undefined]) {
      test(causeStack, stack, stackWithOwnFrames)
    }
    // V8 begins the stack of an error without a name with its message
    test(
      'Error: cause\n    at failInTest (test.js:1:2)',
      `${MESSAGE}\n    at create (library.js:5:6)`,
      `${NAME}: ${MESSAGE}\n    at failInTest (test.js:1:2)`,
    )
  })

  it('stacks of Firefox and Safari, which have the frames alone: the name and the message, and then the whole stack of the cause, or the own one if that is empty or missing', () => {
    const stack = 'create@library.js:5:6'
    test(
      'failInTest@test.js:1:2\nrun@run.js:3:4',
      stack,
      `${NAME}: ${MESSAGE}\nfailInTest@test.js:1:2\nrun@run.js:3:4`,
    )
    for (const causeStack of ['', null, undefined]) {
      test(causeStack, stack, `${NAME}: ${MESSAGE}\n${stack}`)
    }
  })
})

/** Gives the error the text of a value as JSON, so that a test can state the whole message */
function format(value: unknown): string {
  // JSON.stringify gives no text for undefined
  return value == null ? String(value) : JSON.stringify(value)
}

/** Creates the error in a function of its own, so that a test can look for this function in a stack */
function createVariantError(error: unknown): TestVariantsError {
  return new TestVariantsError({ error, args: { a: 1 }, testIndex: 5 }, format)
}

/** Creates the error of a test in a function of its own, so that a test can look for this function in a stack */
function failInTest(message: string): Error {
  return new Error(message)
}

/**
 * Whether the engine begins the stack of an error with its name and its message, as V8 does. Firefox and Safari give the
 * frames alone
 */
const IS_MESSAGE_IN_STACK = !!new Error('text').stack?.startsWith('Error: text')
