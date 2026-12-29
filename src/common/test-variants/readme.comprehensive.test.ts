/**
 * Comprehensive test verifying all README-documented functionality
 *
 * Each test verifies actual behavior, not just that options are accepted
 */

import { describe, it, expect, vi } from 'vitest'
import { createTestVariants } from 'src/common/test-variants/createTestVariants'
import {
  AbortControllerFast,
  AbortError,
  type IAbortSignalFast,
} from '@flemist/abort-controller-fast'
import {
  ClockMock,
  clockReal,
  delay,
  type IClock,
  TimeoutError,
  waitClockTimeMock,
  waitMicrotasks,
} from '@flemist/simple-utils'
import type {
  ModeChangeEvent,
  ParallelOptions,
  TestVariantsLogOptions,
  TestVariantsLogType,
  TestVariantsRunOptions,
} from 'src/common/test-variants/types'
import { ClockStalled } from './-test/helpers/ClockStalled'
import { runWithClock } from './-test/helpers/runWithClock'

describe('README comprehensive', () => {
  // region createTestVariants and parameter templates

  it('cartesian product: static templates generate all combinations', async () => {
    const calls: { a: number; b: string; c: boolean }[] = []

    const testVariants = createTestVariants(
      ({ a, b, c }: { a: number; b: string; c: boolean }) => {
        calls.push({ a, b, c })
      },
    )

    await testVariants({
      a: [1, 2],
      b: ['x', 'y'],
      c: [true, false],
    })({ log: false })

    // 2 * 2 * 2 = 8 combinations
    expect(calls.length).toBe(8)
    // Verify all combinations exist
    expect(calls).toContainEqual({ a: 1, b: 'x', c: true })
    expect(calls).toContainEqual({ a: 1, b: 'x', c: false })
    expect(calls).toContainEqual({ a: 1, b: 'y', c: true })
    expect(calls).toContainEqual({ a: 1, b: 'y', c: false })
    expect(calls).toContainEqual({ a: 2, b: 'x', c: true })
    expect(calls).toContainEqual({ a: 2, b: 'x', c: false })
    expect(calls).toContainEqual({ a: 2, b: 'y', c: true })
    expect(calls).toContainEqual({ a: 2, b: 'y', c: false })
  })

  it('options: nothing, null, and an empty object mean the defaults', async () => {
    const consoleLog = vi.spyOn(console, 'log').mockReturnValue(undefined)
    const calls: number[] = []
    const run = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })({ a: [1, 2] })

    for (const options of [undefined, null, {}]) {
      await run(options)
      expect(calls.splice(0)).toEqual([1, 2])
      // The start, the mode, and the end
      expect(consoleLog).toHaveBeenCalledTimes(3)
      consoleLog.mockClear()
    }
    consoleLog.mockRestore()
  })

  it('dynamic templates: values depend on previously assigned parameters', async () => {
    const calls: { a: number; b: number; c: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b, c }: { a: number; b: number; c: number }) => {
        calls.push({ a, b, c })
      },
    )

    await testVariants({
      a: [1, 2],
      b: ({ a }) => (a === 1 ? [10, 11] : [20]),
      c: ({ a, b }) => [a + b],
    })({ log: false })

    // a=1: b=[10,11], so 2 combos; a=2: b=[20], so 1 combo = 3 total
    expect(calls.length).toBe(3)
    expect(calls).toContainEqual({ a: 1, b: 10, c: 11 })
    expect(calls).toContainEqual({ a: 1, b: 11, c: 12 })
    expect(calls).toContainEqual({ a: 2, b: 20, c: 22 })
  })

  it('dynamic templates: get only the parameters that are assigned before them, in every mode', async () => {
    for (const mode of ['forward', 'backward', 'random'] as const) {
      const templateArgs: object[] = []

      const testVariants = createTestVariants(
        (_: { a: number; b: number; c: number }) => {},
      )

      await testVariants({
        a: [1, 2],
        b: args => {
          templateArgs.push({ ...args })
          return [3, 4]
        },
        c: [5, 6],
      })({
        log: false,
        limitTests: 8,
        iterationModes: [{ mode }],
      })

      expect(templateArgs.length).toBeGreaterThan(1)
      for (const args of templateArgs) {
        expect(args).toEqual({ a: expect.any(Number) })
      }
    }
  })

  it('dynamic template returning empty array: skips that branch', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push(a * 10 + b)
      },
    )

    await testVariants({
      a: [1, 2, 3],
      b: ({ a }) => (a === 2 ? [] : [1, 2]),
    })({ log: false })

    // a=1: b=[1,2], a=2: b=[], a=3: b=[1,2] => 4 calls
    expect(calls.length).toBe(4)
    expect(calls).toContainEqual(11)
    expect(calls).toContainEqual(12)
    expect(calls).toContainEqual(31)
    expect(calls).toContainEqual(32)
    // a=2 branch is completely skipped
    expect(calls.filter(c => Math.floor(c / 10) === 2)).toEqual([])
  })

  it('static templates: the test gets the values themselves, not their copies', async () => {
    const value = { id: 1 }
    const calls: unknown[] = []

    const testVariants = createTestVariants(({ a }: { a: unknown }) => {
      calls.push(a)
    })

    await testVariants({ a: [undefined, null, value] })({ log: false })

    expect(calls.length).toBe(3)
    expect(calls[0]).toBe(undefined)
    expect(calls[1]).toBe(null)
    expect(calls[2]).toBe(value)
  })

  // endregion

  // region Test function return values

  it('test returning number: adds to iterations count', async () => {
    const testVariants = createTestVariants(() => {
      return 5
    })

    const result = await testVariants({
      a: [1, 2],
    })({ log: false })

    // 2 variants, each returning 5 => iterations = 5 + 5 = 10
    expect(result.iterations).toBe(10)
  })

  it('test returning iterations object: both sync and async counted', async () => {
    const testVariants = createTestVariants(() => {
      return { iterationsAsync: 3, iterationsSync: 7 }
    })

    const result = await testVariants({
      a: [1, 2],
    })({ log: false })

    // 2 variants * (3 + 7) = 20
    expect(result.iterations).toBe(20)
  })

  it('async test receives an abortSignal that is not aborted while it runs', async () => {
    let signalWasAbortedDuringTest = true

    const testVariants = createTestVariants(
      async (_args: { a: number }, options) => {
        // Check signal state DURING execution, not after completion
        // (cleanup aborts the signal after testVariants returns)
        signalWasAbortedDuringTest = options.abortSignal.aborted
        await Promise.resolve()
      },
    )

    await testVariants({ a: [1] })({ log: false })

    expect(signalWasAbortedDuringTest).toBe(false)
  })

  // endregion

  // region Waits for other events

  it('yieldInterval: after this many milliseconds, 1000 by default, the run waits for other events before its next test', async () => {
    async function countTestsBeforeEvent(
      isAsync: boolean,
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<number> {
      const clockInternal = new ClockMock()
      let tests = 0
      let testsBeforeEvent = 0

      const testVariants = createTestVariants((_: { a: number }) => {
        tests++
        clockInternal.time.addValue(400)
        if (isAsync) {
          return Promise.resolve()
        }
      })

      void waitMicrotasks().then(() => {
        testsBeforeEvent = tests
      })
      await testVariants({ a: [1, 2, 3, 4, 5, 6] })({
        log: false,
        clockInternal,
        ...options,
      })

      return testsBeforeEvent
    }

    for (const isAsync of [false, true]) {
      expect(
        await countTestsBeforeEvent(isAsync, { yieldInterval: 1600 }),
      ).toBe(4)
      for (const yieldInterval of [undefined, null, true]) {
        expect(await countTestsBeforeEvent(isAsync, { yieldInterval })).toBe(3)
      }
      // Without these waits, the event comes at the end of the run
      for (const yieldInterval of [false, 0]) {
        expect(await countTestsBeforeEvent(isAsync, { yieldInterval })).toBe(6)
      }
    }
    // Here all tests start before the first of them ends, the fourth one after 1200 ms
    expect(await countTestsBeforeEvent(true, { parallel: true })).toBe(4)
  })

  it('sync tests run inside of the call, before it returns the promise, until the run waits for other events', async () => {
    const calls: number[] = []
    const promise = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })({ a: [1, 2, 3] })({ log: false, onModeChange: () => {} })

    expect(calls).toEqual([1, 2, 3])
    await promise
  })

  it('the run lets waiting events run before its end, so that short runs in a row do not block them', async () => {
    let isEventHandled = false
    void waitMicrotasks().then(() => {
      isEventHandled = true
    })

    await createTestVariants(() => {})({ a: [1] })({ log: false })

    expect(isEventHandled).toBe(true)
  })

  // endregion

  // region Log options

  it('log func receives all enabled log types', async () => {
    const receivedLogs: { type: TestVariantsLogType; message: string }[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) throw new Error('test error')
    })

    await testVariants({ a: [1, 2, 3] })({
      log: {
        start: true,
        progress: false,
        completed: true,
        error: true,
        modeChange: true,
        debug: false,
        func: (type, message) => receivedLogs.push({ type, message }),
      },
      findBestError: { dontThrowIfError: true },
    })

    const types = receivedLogs.map(l => l.type)
    expect(types).toEqual(['start', 'modeChange', 'error', 'completed'])
    // Verify messages contain expected content
    expect(receivedLogs[1].message).toBe('[test-variants] mode[0]: forward')
    if (
      typeof window === 'undefined' ||
      window.navigator.userAgent.includes('Chrome')
    ) {
      expect(receivedLogs.find(l => l.type === 'start')?.message).toContain(
        'memory',
      )
      expect(receivedLogs.find(l => l.type === 'error')?.message).toContain(
        'test error',
      )
    }
  })

  it('log: false disables all logging', async () => {
    const receivedLogs: string[] = []
    const log = {
      start: false,
      progress: false,
      completed: false,
      error: false,
      modeChange: false,
      func: (_: TestVariantsLogType, message: string) => {
        receivedLogs.push(message)
      },
    } as const

    await createTestVariants(() => {})({ a: [1, 2] })({ log })

    const testVariantsFailed = createTestVariants(() => {
      throw new Error('error of test')
    })
    await expect(
      testVariantsFailed({ a: [1, 2] })({
        log,
        onError: () => {
          throw new Error('error of onError')
        },
      }),
    ).rejects.toThrow('error of onError')

    expect(receivedLogs).toEqual([])
  })

  it('log.modeChange: the first mode is logged at the start, later modes only together with a progress message', async () => {
    // Each test takes 10 ms, so the only progress message comes before the sixth test
    async function getLogs(
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<string[]> {
      const clockInternal = new ClockMock()
      const logs: string[] = []
      await createTestVariants((_: { a: number }) => {
        clockInternal.time.addValue(10)
      })({ a: [1, 2] })({
        log: {
          progress: 45,
          func: (type, message) => {
            logs.push(type === 'modeChange' ? message : type)
          },
        },
        clockInternal,
        ...options,
      })
      return logs
    }

    expect(
      await getLogs({
        iterationModes: [
          { mode: 'forward' },
          { mode: 'backward' },
          { mode: 'forward' },
        ],
      }),
    ).toEqual([
      'start',
      '[test-variants] mode[0]: forward',
      '[test-variants] mode[2]: forward',
      'progress',
      'completed',
    ])
    // The only mode has a new turn in each cycle, but the log has shown it already
    expect(await getLogs({ cycles: 4 })).toEqual([
      'start',
      '[test-variants] mode[0]: forward',
      'progress',
      'completed',
    ])
  })

  it('log.progress: true means a message every 5000 ms, like the default, and false and 0 mean none', async () => {
    async function getTestsAtMessages(
      progress: TestVariantsLogOptions['progress'],
    ): Promise<number[]> {
      const clockInternal = new ClockMock()
      const testsAtMessages: number[] = []
      let tests = 0
      await createTestVariants(() => {
        tests++
        clockInternal.time.addValue(1000)
      })({ a: Array.from({ length: 12 }, (_, i) => i) })({
        log: {
          progress,
          func: type => {
            if (type === 'progress') {
              testsAtMessages.push(tests)
            }
          },
        },
        clockInternal,
      })
      return testsAtMessages
    }

    for (const progress of [true, null, undefined, 5000]) {
      expect(await getTestsAtMessages(progress)).toEqual([5, 10])
    }
    for (const progress of [false, 0]) {
      expect(await getTestsAtMessages(progress)).toEqual([])
    }
  })

  it('log.progress: the messages come also while an async test runs', async () => {
    const clockInternal = new ClockMock()
    const messages: string[] = []

    await runWithClock(clockInternal, () =>
      createTestVariants(async (_: { a: number }) => {
        await delay(12_000, null, clockInternal)
      })({ a: [1, 2] })({
        log: {
          func: (_type, message) => {
            messages.push(message.split('),')[0])
          },
        },
        // While the run waited for other events, this clock would move on to the next message
        yieldInterval: false,
        clockInternal,
      }),
    )

    expect(messages.slice(2)).toEqual([
      '[test-variants] tests: 1 (5.0s',
      '[test-variants] tests: 1 (10s',
      '[test-variants] tests: 2 (15s',
      '[test-variants] tests: 2 (20s',
      '[test-variants] end, tests: 2 (24s',
    ])
  })

  it('log.error: an error of the test and an error of a callback are both logged', async () => {
    async function getErrorLogs(
      callbackName: 'onStart' | 'onEnd' | 'onError' | 'onModeChange',
      isAsync: boolean,
    ): Promise<string[]> {
      const messages: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        if (a === 2) {
          throw new Error('error of test')
        }
      })

      await expect(
        testVariants({ a: [1, 2] })({
          log: createErrorLog(messages),
          [callbackName]: (event: { args?: { a: number } }) => {
            if (event.args?.a === 1) {
              return
            }
            const error = new Error('error of callback')
            if (isAsync) {
              return Promise.reject(error)
            }
            throw error
          },
        }),
      ).rejects.toThrow('error of callback')

      return messages
    }

    const errorOfTest =
      '[test-variants] error variant: {"a":2}\ntests: 1\n"error of test"'

    for (const isAsync of [false, true]) {
      expect(await getErrorLogs('onStart', isAsync)).toEqual([
        '[test-variants] error in onStart: {"args":{"a":2},"tests":1}\n"error of callback"',
      ])
      expect(await getErrorLogs('onEnd', isAsync)).toEqual([
        errorOfTest,
        '[test-variants] error in onEnd: {"args":{"a":2},"tests":1,"error":"error of test"}\n"error of callback"',
      ])
      expect(await getErrorLogs('onError', isAsync)).toEqual([
        errorOfTest,
        '[test-variants] error in onError: {"error":"error of test","args":{"a":2},"tests":1}\n"error of callback"',
      ])
      expect(await getErrorLogs('onModeChange', isAsync)).toEqual([
        '[test-variants] error in onModeChange: {"mode":{"mode":"forward"},"modeIndex":0,"tests":0}\n"error of callback"',
      ])
    }
  })

  it('log.error: an error of a callback is logged also after another error has ended the run', async () => {
    const messages: string[] = []

    const testVariants = createTestVariants(async (_: { a: number }) => {})

    await expect(
      testVariants({ a: [1, 2] })({
        parallel: 2,
        log: createErrorLog(messages),
        onEnd: ({ args }) => {
          throw new Error(`error of variant ${args.a}`)
        },
      }),
    ).rejects.toThrow('error of variant 1')

    expect(messages.map(o => o.split('\n')[1])).toEqual([
      '"error of variant 1"',
      '"error of variant 2"',
    ])
  })

  it('log.error: an error of a dynamic template or of getSeed is logged with the args that are known by then', async () => {
    const testVariants = createTestVariants((_: { a: number; b: number }) => {})

    for (const parallel of [1, 2]) {
      const messages: string[] = []

      await expect(
        testVariants({
          a: [1, 2],
          b: ({ a }) => {
            if (a === 2) {
              throw new Error('error of b')
            }
            return [3]
          },
        })({ parallel, log: createErrorLog(messages) }),
      ).rejects.toThrow('error of b')

      await expect(
        testVariants({ a: [1, 2], b: [3] })({
          parallel,
          log: createErrorLog(messages),
          getSeed: ({ tests }) => {
            if (tests === 1) {
              throw new Error('error of getSeed')
            }
          },
        }),
      ).rejects.toThrow('error of getSeed')

      // With the option off, this error is not logged
      await expect(
        testVariants({
          a: () => {
            throw new Error('error of a')
          },
          b: [3],
        })({ parallel, log: { ...createErrorLog(messages), error: false } }),
      ).rejects.toThrow('error of a')

      expect(messages).toEqual([
        '[test-variants] cannot create the next variant, args: {"a":2}\n"error of b"',
        '[test-variants] cannot create the next variant, args: {"a":2,"b":3}\n"error of getSeed"',
      ])
    }
  })

  it('log.debug: with findBestError, a message after each error tells whether it is the best one now', async () => {
    const messages: string[] = []

    const testVariants = createTestVariants((_: { a: object }) => {
      throw new Error('error')
    })

    await testVariants({
      // New objects at each call, so the run cannot find the variants of the errors. The first error then stays the best one
      a: () => [{ id: 1 }, { id: 2 }],
    })({
      findBestError: { dontThrowIfError: true },
      log: {
        debug: true,
        func: (type, message) => {
          if (type === 'debug') {
            messages.push(message)
          }
        },
      },
    })

    expect(messages).toEqual([
      '[test-variants] error of the test 0, the best one now: true',
      '[test-variants] error of the test 1, the best one now: false',
    ])
  })

  // endregion

  // region abortSignal

  it('abortSignal: abort stops execution and signal.aborted becomes true', async () => {
    const abortController = new AbortControllerFast()
    const callArgs: number[] = []
    let signalAbortedInsideTest = false

    const testVariants = createTestVariants(
      async ({ a }: { a: number }, options) => {
        callArgs.push(a)
        if (a === 3) {
          abortController.abort()
          signalAbortedInsideTest = options.abortSignal.aborted
        }
        await Promise.resolve()
      },
    )

    try {
      await testVariants({ a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })({
        log: false,
        abortSignal: abortController.signal,
      })
    } catch {
      // Abort throws
    }

    // Execution stopped at or shortly after a=3
    expect(callArgs.length).toBeLessThanOrEqual(4)
    expect(callArgs).toContain(3)
    expect(signalAbortedInsideTest).toBe(true)
  })

  it('abortSignal: a test that the abort interrupts is not reported as an error', async () => {
    async function getReports(parallel: number): Promise<string[]> {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const reports: string[] = []

      const testVariants = createTestVariants(
        async ({ a }: { a: number }, { abortSignal }) => {
          if (a === 2) {
            abortController.abort(reason)
          }
          await Promise.resolve()
          abortSignal.throwIfAborted()
        },
      )

      await expect(
        testVariants({ a: [1, 2, 3] })({
          log: {
            start: false,
            progress: false,
            modeChange: false,
            func: type => reports.push(type),
          },
          abortSignal: abortController.signal,
          onError: () => {
            reports.push('onError')
          },
          parallel,
        }),
      ).rejects.toBe(reason)

      return reports
    }

    expect(await getReports(1)).toEqual([])
    expect(await getReports(2)).toEqual([])
  })

  it('abortSignal: a signal aborted before the run lets no test run, and the log stays empty', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    abortController.abort(reason)
    let calls = 0
    const messages: string[] = []

    const testVariants = createTestVariants(() => {
      calls++
    })

    await expect(
      testVariants({ a: [1, 2] })({
        log: { func: (_, message) => messages.push(message) },
        abortSignal: abortController.signal,
      }),
    ).rejects.toBe(reason)
    expect(calls).toBe(0)
    expect(messages).toEqual([])
  })

  it('abortSignal: the run picks no other variant after an abort during its wait for other events', async () => {
    const abortController = new AbortControllerFast()
    const reason = new Error('aborted by user')
    const clockInternal = new ClockMock()
    let seeds = 0

    const testVariants = createTestVariants(() => {
      clockInternal.time.addValue(1)
      void waitMicrotasks().then(() => {
        abortController.abort(reason)
      })
    })

    await expect(
      testVariants({ a: [1, 2] })({
        log: false,
        yieldInterval: 1,
        getSeed: () => {
          seeds++
        },
        abortSignal: abortController.signal,
        clockInternal,
      }),
    ).rejects.toBe(reason)
    expect(seeds).toBe(1)
  })

  it('abortSignal: the run leaves no subscription in the signal after its end', async () => {
    let subscriptions = 0
    const abortSignal: IAbortSignalFast = {
      aborted: false,
      reason: undefined,
      throwIfAborted: () => {},
      subscribe: () => {
        subscriptions++
        return () => {
          subscriptions--
        }
      },
    }

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      if (a === 2) {
        throw new Error('error')
      }
    })

    await testVariants({ a: [1] })({ log: false, abortSignal })
    expect(subscriptions).toBe(0)

    await expect(
      testVariants({ a: [1, 2] })({ log: false, abortSignal }),
    ).rejects.toThrow('error')
    expect(subscriptions).toBe(0)
  })

  it('abortSignal: the signal of the tests aborts after the end of the run with an AbortError that says so', async () => {
    let abortSignal!: IAbortSignalFast
    const testVariants = createTestVariants((_: { a: number }, options) => {
      abortSignal = options.abortSignal
    })

    await testVariants({ a: [1] })({ log: false })

    expect(abortSignal.aborted).toBe(true)
    expect(abortSignal.reason).toBeInstanceOf(AbortError)
    expect(abortSignal.reason.message).toBe('[test-variants] the run has ended')
  })

  // endregion

  // region Parallel execution

  it('parallel: true allows unlimited concurrency', async () => {
    let maxConcurrent = 0
    let current = 0

    const testVariants = createTestVariants(async () => {
      current++
      maxConcurrent = Math.max(maxConcurrent, current)
      await new Promise(r => setTimeout(r, 20))
      current--
    })

    await testVariants({ a: [1, 2, 3, 4, 5, 6] })({
      log: false,
      parallel: true,
    })

    // With unlimited parallel, all 6 should start concurrently
    expect(maxConcurrent).toBe(6)
  })

  it('parallel: number limits concurrency to that number, and a fraction to the integer below it', async () => {
    async function getMaxConcurrent(parallel: number): Promise<number> {
      let maxConcurrent = 0
      let current = 0

      const testVariants = createTestVariants(async () => {
        current++
        maxConcurrent = Math.max(maxConcurrent, current)
        await new Promise(r => setTimeout(r, 5))
        current--
      })

      await testVariants({ a: [1, 2, 3, 4, 5, 6] })({ log: false, parallel })

      return maxConcurrent
    }

    expect(await getMaxConcurrent(2)).toBe(2)
    expect(await getMaxConcurrent(2.5)).toBe(2)
    expect(await getMaxConcurrent(1.5)).toBe(1)
    // At least one test has to run at a time
    expect(await getMaxConcurrent(0.5)).toBe(1)
    expect(await getMaxConcurrent(0)).toBe(1)
  })

  it('parallel: Infinity allows unlimited concurrency, and the run waits for the end of its tests', async () => {
    async function check(parallel: number | ParallelOptions): Promise<void> {
      let maxConcurrent = 0
      let current = 0

      const testVariants = createTestVariants(async ({ a }: { a: number }) => {
        current++
        maxConcurrent = Math.max(maxConcurrent, current)
        await new Promise(r => setTimeout(r, 5))
        current--
        if (a === 3) {
          throw new Error('error at 3')
        }
      })

      await expect(
        testVariants({ a: [1, 2, 3] })({ log: false, parallel }),
      ).rejects.toThrow('error at 3')

      expect(maxConcurrent).toBe(3)
      expect(current).toBe(0)
    }

    await check(Infinity)
    await check({ count: Infinity })
  })

  it('parallel: the run fills all free slots at once, also when each turn of a mode makes only one test', async () => {
    let maxConcurrent = 0
    let current = 0

    // The tests end in a microtask. So they run at the same time only if the run starts them without a break
    const testVariants = createTestVariants(async () => {
      current++
      maxConcurrent = Math.max(maxConcurrent, current)
      await Promise.resolve()
      current--
    })

    await testVariants({ a: [1, 2, 3, 4, 5, 6] })({
      log: false,
      parallel: 4,
      iterationModes: [
        { mode: 'forward', limitTests: 1 },
        { mode: 'backward', limitTests: 1 },
      ],
    })

    expect(maxConcurrent).toBe(4)
  })

  it(
    'parallel: the tests of a parallel run can start parallel runs themselves',
    { timeout: 5000 },
    async () => {
      let calls = 0
      const testVariantsInner = createTestVariants(async () => {
        calls++
        await Promise.resolve()
      })
      const testVariants = createTestVariants(async () => {
        await testVariantsInner({ b: [1, 2, 3] })({ log: false, parallel: 2 })
      })

      await testVariants({ a: [1, 2, 3] })({ log: false, parallel: 2 })

      expect(calls).toBe(9)
    },
  )

  it('parallel: false runs sequentially', async () => {
    const order: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      order.push(a)
      await Promise.resolve()
    })

    await testVariants({ a: [3, 1, 2] })({
      log: false,
      parallel: false,
    })

    // Sequential means order preserved
    expect(order).toEqual([3, 1, 2])
  })

  it('parallel: an error stops the run, and the tests that it interrupts are not reported as errors', async () => {
    const calls: number[] = []
    const reports: string[] = []

    const testVariants = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        calls.push(a)
        await Promise.resolve()
        if (a === 1) {
          throw new Error('error at 1')
        }
        // Without the abort, the test would wait forever
        await new Promise((_, reject) => abortSignal.subscribe(reject))
      },
    )

    await expect(
      testVariants({ a: [1, 2, 3, 4, 5, 6] })({
        log: {
          start: false,
          progress: false,
          modeChange: false,
          func: type => reports.push(type),
        },
        onError: ({ args }) => {
          reports.push(`onError ${args.a}`)
        },
        parallel: 2,
      }),
    ).rejects.toThrow('error at 1')

    expect(calls).toEqual([1, 2])
    expect(reports).toEqual(['error', 'onError 1'])
  })

  it('parallel: when a template function throws, the run aborts the signals of its tests, and waits for their end', async () => {
    let running = 0

    const testVariants = createTestVariants(
      async (_: { a: number; b: number }, { abortSignal }) => {
        running++
        await new Promise(resolve => {
          abortSignal.subscribe(() => setTimeout(resolve, 5))
        })
        running--
      },
    )

    await expect(
      testVariants({
        a: [1, 2, 3],
        b: ({ a }) => {
          if (a === 3) {
            throw new Error('error in template')
          }
          return [1]
        },
      })({ log: false, parallel: 4 }),
    ).rejects.toThrow('error in template')

    expect(running).toBe(0)
  })

  it('parallel.sequentialOnError: does not lose the variants that run at the time of the first error', async () => {
    const testVariants = createTestVariants(
      async ({ a }: { a: number }, { abortSignal }) => {
        if (a === 1) {
          await new Promise(r => setTimeout(r, 10))
          abortSignal.throwIfAborted()
        }
        throw new Error(`error at ${a}`)
      },
    )

    const result = await testVariants({ a: [1, 2] })({
      log: false,
      parallel: { count: 2, sequentialOnError: true },
      findBestError: { dontThrowIfError: true },
    })

    expect(result.bestError?.args).toEqual({ a: 1 })
  })

  it('parallel.sequentialOnError: after the first error the variants run one at a time', async () => {
    let concurrent = 0
    let hasError = false
    const concurrentAfterError: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      concurrent++
      if (hasError) {
        concurrentAfterError.push(concurrent)
      }
      await new Promise(r => setTimeout(r, a === 6 ? 1 : 10))
      concurrent--
      if (a === 6) {
        hasError = true
        throw new Error('error at 6')
      }
    })

    await testVariants({ a: [1, 2, 3, 4, 5, 6] })({
      log: false,
      parallel: { count: 3, sequentialOnError: true },
      iterationModes: [{ mode: 'backward' }],
      findBestError: { dontThrowIfError: true },
    })

    expect(concurrentAfterError).toEqual([1, 1, 1])
  })

  it('parallel.sequentialOnError: the variants run one at a time also after an error during a wait for other events', async () => {
    const clockInternal = new ClockMock()
    let concurrent = 0
    const concurrentAtStart: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      concurrent++
      concurrentAtStart.push(concurrent)
      clockInternal.time.addValue(1)
      if (a === 4) {
        // Ends while the run waits after the start of the second test
        await waitMicrotasks()
      } else {
        await new Promise(r => setTimeout(r, 20))
      }
      concurrent--
      if (a === 4) {
        throw new Error('error at 4')
      }
    })

    await testVariants({ a: [1, 2, 3, 4] })({
      log: false,
      parallel: { count: 3, sequentialOnError: true },
      yieldInterval: 1,
      iterationModes: [{ mode: 'backward' }],
      findBestError: { dontThrowIfError: true },
      clockInternal,
    })

    expect(concurrentAtStart).toEqual([1, 2, 1, 1])
  })

  // endregion

  // region Global limits

  it('limitTests: stops after exactly N tests', async () => {
    let callCount = 0

    const testVariants = createTestVariants(() => {
      callCount++
    })

    const result = await testVariants({ a: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })({
      log: false,
      limitTests: 4,
    })

    expect(callCount).toBe(4)
    expect(result.iterations).toBe(4)
  })

  it('cycles: runs through all variants multiple times', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })

    await testVariants({ a: [1, 2] })({
      log: false,
      cycles: 3,
    })

    // 2 variants * 3 cycles = 6 calls
    expect(calls.length).toBe(6)
    expect(calls).toEqual([1, 2, 1, 2, 1, 2])
  })

  // endregion

  // region Iteration modes

  it('forward mode: iterates from first to last variant', async () => {
    const calls: { a: number; b: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push({ a, b })
      },
    )

    await testVariants({ a: [1, 2], b: [10, 20] })({
      log: false,
      iterationModes: [{ mode: 'forward' }],
    })

    // Forward: rightmost (b) cycles first, then a
    expect(calls).toEqual([
      { a: 1, b: 10 },
      { a: 1, b: 20 },
      { a: 2, b: 10 },
      { a: 2, b: 20 },
    ])
  })

  it('backward mode: iterates from last to first variant', async () => {
    const calls: { a: number; b: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push({ a, b })
      },
    )

    await testVariants({ a: [1, 2], b: [10, 20] })({
      log: false,
      iterationModes: [{ mode: 'backward' }],
    })

    // Backward: starts from last combination
    expect(calls).toEqual([
      { a: 2, b: 20 },
      { a: 2, b: 10 },
      { a: 1, b: 20 },
      { a: 1, b: 10 },
    ])
  })

  it('random mode: generates random valid combinations', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })

    // Random mode needs global limitTests because it's excluded from cycles calculation
    await testVariants({ a: [1, 2, 3, 4, 5] })({
      log: false,
      limitTests: 20,
      iterationModes: [{ mode: 'random' }],
    })

    expect(calls.length).toBe(20)
    // All values should be valid (1-5)
    calls.forEach(c => expect([1, 2, 3, 4, 5]).toContain(c))
    // With 20 calls over 5 values, highly likely all values appear
    expect(new Set(calls).size).toBeGreaterThanOrEqual(4)
  })

  it('random mode: reaches limitTests when a dynamic template returns an empty array for most values', async () => {
    const calls: { a: number; b: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push({ a, b })
      },
    )

    await testVariants({
      a: [1, 2, 3],
      b: ({ a }) => (a === 1 ? [10] : []),
    })({
      log: false,
      limitTests: 100,
      iterationModes: [{ mode: 'random' }],
    })

    expect(calls.length).toBe(100)
    expect(calls.filter(o => o.a !== 1 || o.b !== 10)).toEqual([])
  })

  it('attemptsPerVariant: repeats each variant N times', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })

    await testVariants({ a: [1, 2, 3] })({
      log: false,
      iterationModes: [{ mode: 'forward', attemptsPerVariant: 2 }],
    })

    expect(calls).toEqual([1, 1, 2, 2, 3, 3])
  })

  it('mode limitTests: limits tests within that mode before switching', async () => {
    const modeTests: { mode: string; count: number }[] = []
    let currentMode = ''
    let modeCallCount = 0

    const testVariants = createTestVariants(() => {
      modeCallCount++
    })

    // Use global limitTests to stop after one round of mode switches
    await testVariants({ a: [1, 2, 3, 4, 5] })({
      log: false,
      limitTests: 5, // Stop after 2 + 3 tests
      onModeChange: event => {
        if (currentMode) {
          modeTests.push({ mode: currentMode, count: modeCallCount })
        }
        currentMode = event.mode.mode
        modeCallCount = 0
      },
      iterationModes: [
        { mode: 'forward', limitTests: 2 },
        { mode: 'backward', limitTests: 3 },
      ],
    })
    modeTests.push({ mode: currentMode, count: modeCallCount })

    // First mode runs 2 tests, second runs 3 tests (total 5 = global limit)
    expect(modeTests).toEqual([
      { mode: 'forward', count: 2 },
      { mode: 'backward', count: 3 },
    ])
  })

  it('multiple modes switch in sequence', async () => {
    const modeChanges: string[] = []

    const testVariants = createTestVariants(() => {})

    // Use global limitTests to stop after exactly one round through all modes
    await testVariants({ a: [1, 2, 3] })({
      log: false,
      limitTests: 3, // 1 + 1 + 1 = 3 tests total
      onModeChange: event => {
        modeChanges.push(event.mode.mode)
      },
      iterationModes: [
        { mode: 'forward', limitTests: 1 },
        { mode: 'random', limitTests: 1 },
        { mode: 'backward', limitTests: 1 },
      ],
    })

    expect(modeChanges).toEqual(['forward', 'random', 'backward'])
  })

  /** Runs the variants a=1, a=2, etc. Gives for each turn of a mode the mode and the values of `a` that it tests */
  async function getTurns(
    variantsCount: number,
    options: TestVariantsRunOptions<{ a: number }>,
    failedVariant?: number,
  ): Promise<string[]> {
    const turns: string[] = []
    const testVariants = createTestVariants(({ a }: { a: number }) => {
      turns[turns.length - 1] += ` ${a}`
      if (a === failedVariant) {
        throw new Error('error')
      }
    })
    await testVariants({
      a: Array.from({ length: variantsCount }, (_, i) => i + 1),
    })({
      log: false,
      onModeChange: ({ mode }) => {
        turns.push(mode.mode)
      },
      ...options,
    })
    return turns
  }

  it('cycles: the last test of a cycle completes it, also when it reaches the limitTests of the mode', async () => {
    expect(
      await getTurns(2, {
        iterationModes: [{ mode: 'forward', limitTests: 2 }],
      }),
    ).toEqual(['forward 1 2'])

    expect(
      await getTurns(2, {
        cycles: 2,
        iterationModes: [{ mode: 'backward', limitTests: 2 }],
      }),
    ).toEqual(['backward 2 1', 'backward 2 1'])

    expect(
      await getTurns(4, {
        iterationModes: [
          { mode: 'forward', limitTests: 3 },
          { mode: 'backward', limitTests: 1 },
        ],
      }),
    ).toEqual([
      ...['forward 1 2 3', 'backward 4'],
      ...['forward 4', 'backward 3'],
      ...['forward 1 2 3', 'backward 2'],
      ...['forward 4', 'backward 1'],
    ])
  })

  it('iterationModes: when no variant is left, the run ends, and no other mode begins', async () => {
    const options: TestVariantsRunOptions<{ a: number }> = {
      cycles: 3,
      iterationModes: [
        { mode: 'forward' },
        { mode: 'random', limitTests: 5 },
        { mode: 'backward' },
      ],
      findBestError: { dontThrowIfError: true },
    }
    expect(await getTurns(0, options)).toEqual(['forward'])
    // After an error of the first variant, there is no better one
    expect(await getTurns(3, options, 1)).toEqual(['forward 1'])
  })

  it('iterationModes: a random mode with nearBestError and one without it in the same run', async () => {
    // Each random pick goes to the same variant, because Math.random always gives the same number
    const mathRandom = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    const turns = await getTurns(
      9,
      {
        limitTests: 12,
        iterationModes: [
          { mode: 'random', limitTests: 3 },
          { mode: 'random', limitTests: 3, nearBestError: true },
        ],
        findBestError: { dontThrowIfError: true },
      },
      5,
    )
    mathRandom.mockRestore()
    expect(turns).toEqual([
      'random 5 3 3',
      // The variants near a=5, and then random ones again
      'random 1 3 4',
      'random 3 3 3',
      'random 3 3 3',
    ])
  })

  it('findBestError: an error that excludes all variants that another mode has left completes the cycle of this mode', async () => {
    const options: TestVariantsRunOptions<{ a: number }> = {
      iterationModes: [
        { mode: 'forward', limitTests: 2 },
        { mode: 'backward' },
      ],
      findBestError: { dontThrowIfError: true },
    }
    // Without the error, forward has 3 and 4 left after its first turn
    expect(await getTurns(4, options)).toEqual([
      ...['forward 1 2', 'backward 4 3 2 1'],
      ...['forward 3 4', 'backward 4 3 2 1'],
    ])
    expect(await getTurns(4, options, 3)).toEqual([
      'forward 1 2',
      'backward 4 3 2 1',
    ])
  })

  // endregion

  // region findBestError

  it('findBestError.dontThrowIfError: returns error in result instead of throwing', async () => {
    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 3) throw new Error('error at 3')
    })

    const result = await testVariants({ a: [1, 2, 3, 4, 5] })({
      log: false,
      findBestError: { dontThrowIfError: true },
    })

    expect(result.bestError).not.toBeNull()
    expect(result.bestError!.args.a).toBe(3)
    expect(result.bestError!.error.message).toBe('error at 3')
    // README: "tests - number of tests run before the error"
    // Error at a=3 means 2 tests (a=1 and a=2) ran before
    expect(result.bestError!.tests).toBe(2)
  })

  it('findBestError.dontThrowIfError: has no effect beside findBestError, so that this mistake hides no error', async () => {
    // TypeScript reports the mistake only in the call itself, not in a variable
    const options = { log: false, findBestError: true, dontThrowIfError: true }
    const run = createTestVariants((_: { a: number }) => {
      throw new Error('test error')
    })({ a: [1] })

    await expect(run(options)).rejects.toThrow('test error')
  })

  it('without findBestError: throws immediately on first error', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) throw new Error('error at 2')
    })

    await expect(
      testVariants({ a: [1, 2, 3, 4, 5] })({ log: false }),
    ).rejects.toThrow('error at 2')

    // Stopped at error, didn't continue
    expect(calls).toEqual([1, 2])
  })

  it('findBestError: true searches with the defaults of its options, and false does not search', async () => {
    async function getCalls(
      findBestError: TestVariantsRunOptions['findBestError'],
    ): Promise<number[]> {
      const calls: number[] = []
      const run = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (a >= 2) throw new Error(`error at ${a}`)
      })({ a: [1, 2, 3] })
      await expect(
        run({
          log: false,
          iterationModes: [{ mode: 'backward' }],
          findBestError,
        }),
      ).rejects.toThrow(`error at ${findBestError ? 2 : 3}`)
      return calls
    }

    expect(await getCalls({})).toEqual([3, 2, 1])
    expect(await getCalls(true)).toEqual([3, 2, 1])
    expect(await getCalls(false)).toEqual([3])
  })

  it('findBestError.equals: uses custom equality for finding error variant indexes', async () => {
    type ObjArg = { id: number; name: string }

    const testVariants = createTestVariants(({ a }: { a: ObjArg }) => {
      if (a.id === 2) throw new Error('error')
    })

    const result = await testVariants({
      a: [
        { id: 1, name: 'one' },
        { id: 2, name: 'two' },
        { id: 3, name: 'three' },
      ],
    })({
      log: false,
      findBestError: {
        equals: (x: ObjArg, y: ObjArg) => x.id === y.id,
        dontThrowIfError: true,
      },
    })

    expect(result.bestError).not.toBeNull()
    expect(result.bestError!.args.a.id).toBe(2)
  })

  it('findBestError: finds the variants with undefined, -0, and NaN', async () => {
    async function test(errorValue: undefined | number) {
      const values = [0, errorValue, 1]
      for (const template of [values, () => values]) {
        const calls: unknown[] = []

        const testVariants = createTestVariants(
          ({ a }: { a: undefined | number }) => {
            calls.push(a)
            if (Object.is(a, errorValue)) {
              throw new Error('error')
            }
          },
        )

        const result = await testVariants({ a: template })({
          log: false,
          findBestError: { dontThrowIfError: true },
          iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
        })

        expect(result.bestError?.error.message).toBe('error')
        expect(result.bestError!.args.a).toBe(errorValue)
        // The error limits the variants to those before it
        expect(calls).toEqual([0, errorValue, 0])
      }
    }

    await test(undefined)
    await test(-0)
    await test(NaN)
  })

  it('findBestError: returns the first error when a template function creates new objects at each call', async () => {
    const testVariants = createTestVariants(({ a }: { a: { id: number } }) => {
      if (a.id > 1) {
        throw new Error(`error at ${a.id}`)
      }
    })({
      a: () => [{ id: 1 }, { id: 2 }, { id: 3 }],
    })

    const result = await testVariants({
      log: false,
      findBestError: { dontThrowIfError: true },
    })
    expect(result.bestError?.error.message).toBe('error at 2')
    expect(result.bestError!.args).toEqual({ a: { id: 2 } })
    expect(result.bestError!.tests).toBe(1)

    await expect(
      testVariants({ log: false, findBestError: {} }),
    ).rejects.toThrow('error at 2')
  })

  it('findBestError: the attempts that an excluded variant has left go to no other variant', async () => {
    async function test(
      options: TestVariantsRunOptions<{ a: number }>,
      failingTest: number,
      expected: number[],
    ) {
      const calls: number[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (calls.length === failingTest) {
          throw new Error('error')
        }
      })

      await testVariants({ a: [1, 2, 3] })({
        log: false,
        findBestError: { dontThrowIfError: true },
        ...options,
      })

      expect(calls).toEqual(expected)
    }

    // 2 fails at its first attempt, so the second cycle ends before it
    await test(
      {
        iterationModes: [{ mode: 'forward', attemptsPerVariant: 2, cycles: 2 }],
      },
      3,
      [1, 1, 2, 1, 1],
    )
    // 1 fails at its first attempt, so no variant is left
    await test(
      {
        iterationModes: [
          { mode: 'backward', attemptsPerVariant: 2, cycles: 2 },
        ],
      },
      5,
      [3, 3, 2, 2, 1],
    )
    // The turn of the mode forward ends after the first attempt of 2, which then fails in the mode backward. So the cycle
    // of forward is over, and its second turn starts over with 1
    await test(
      {
        cycles: 2,
        iterationModes: [
          { mode: 'forward', attemptsPerVariant: 2, limitTests: 3 },
          { mode: 'backward', limitTests: 2 },
        ],
      },
      5,
      [...[1, 1, 2], ...[3, 2], ...[1, 1], ...[1], ...[1, 1], ...[1]],
    )
  })

  it('findBestError.limitArgOnError: constrains search space on error', async () => {
    const calls: { a: number; b: number }[] = []

    const testVariants = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        calls.push({ a, b })
        if (a === 2 && b === 2) throw new Error('error')
      },
    )

    await testVariants({ a: [1, 2, 3], b: [1, 2, 3] })({
      log: false,
      findBestError: {
        limitArgOnError: true,
        dontThrowIfError: true,
      },
      cycles: 3,
    })

    // After error at (2,2), only variants with a<=2 and b<=2 should be tested
    // Variants with a=3 or b=3 should not appear after the error
    const callsBeforeError = calls.slice(
      0,
      calls.findIndex(c => c.a === 2 && c.b === 2) + 1,
    )
    const callsAfterError = calls.slice(
      calls.findIndex(c => c.a === 2 && c.b === 2) + 1,
    )

    // After error, no calls with a>2 or b>2
    callsAfterError.forEach(c => {
      expect(c.a).toBeLessThanOrEqual(2)
      expect(c.b).toBeLessThanOrEqual(2)
    })
  })

  it('findBestError: after an error, the backward mode skips no smaller variant when a dynamic template returns an empty array', async () => {
    const calls: string[] = []

    const testVariants = createTestVariants(
      ({ a, b, c }: { a: number; b: number; c: number }) => {
        calls.push(`${a}-${b}-${c}`)
        if (a === 2 && b === 1) {
          throw new Error('error')
        }
      },
    )

    await testVariants({
      a: [1, 2],
      b: [1, 2, 3],
      c: ({ a, b }) => (a === 1 && b === 3 ? [] : [1]),
    })({
      log: false,
      iterationModes: [{ mode: 'backward' }],
      findBestError: { dontThrowIfError: true },
    })

    expect(calls).toEqual(['2-3-1', '2-2-1', '2-1-1', '1-2-1', '1-1-1'])
  })

  it('findBestError.limitArgOnError: a variant that it excludes gets no further attempts', async () => {
    for (const limitArgOnError of [true, () => true]) {
      const calls: string[] = []

      const testVariants = createTestVariants(
        ({ a, b }: { a: number; b: number }) => {
          calls.push(`${a}-${b}`)
          if (calls.length === 7) {
            throw new Error('error')
          }
        },
      )

      await testVariants({ a: [1, 2], b: [1, 2, 3] })({
        log: false,
        limitTests: 9,
        iterationModes: [
          { mode: 'forward', attemptsPerVariant: 2, limitTests: 5 },
          { mode: 'backward', limitTests: 2 },
        ],
        findBestError: { limitArgOnError, dontThrowIfError: true },
      })

      expect(calls).toEqual([
        // The turn of the mode forward ends after the first attempt of 1-3
        ...['1-1', '1-1', '1-2', '1-2', '1-3'],
        // The error at 2-2 excludes 1-3, because its b is greater
        ...['2-3', '2-2'],
        ...['2-1', '2-1'],
      ])
    }
  })

  it('findBestError.limitArgOnError function: decides for each arg whether an error limits it by itself', async () => {
    async function getCalls(limitedArg: string): Promise<string[]> {
      const calls: string[] = []
      const testVariants = createTestVariants(
        ({ a, b }: { a: number; b: number }) => {
          calls.push(`${a}-${b}`)
          if (a === 2 && b === 2) throw new Error('error')
        },
      )

      await testVariants({ a: [1, 2], b: [1, 2, 3] })({
        log: false,
        iterationModes: [{ mode: 'backward' }],
        findBestError: {
          limitArgOnError: ({ name, values, maxValueIndex }) => {
            if (name === 'b') {
              expect({ values, maxValueIndex }).toEqual({
                values: [1, 2, 3],
                maxValueIndex: 1,
              })
            }
            return name === limitedArg
          },
          dontThrowIfError: true,
        },
      })
      return calls
    }

    expect(await getCalls('b')).toEqual(['2-3', '2-2', '2-1', '1-2', '1-1'])
    // The order of the variants alone does not exclude 1-3
    expect(await getCalls('a')).toEqual([
      ...['2-3', '2-2', '2-1'],
      ...['1-3', '1-2', '1-1'],
    ])
  })

  it('findBestError.includeErrorVariant: includes error variant in subsequent iterations', async () => {
    let errorCount = 0

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) {
        errorCount++
        throw new Error('error')
      }
    })

    await testVariants({ a: [1, 2, 3] })({
      log: false,
      findBestError: {
        includeErrorVariant: true,
        dontThrowIfError: true,
      },
      cycles: 3,
    })

    // With includeErrorVariant, error variant is retried each cycle
    expect(errorCount).toBeGreaterThan(1)
  })

  // endregion

  // region getSeed

  it('getSeed: seeds are generated and passed to test', async () => {
    const receivedSeeds: number[] = []
    const testsAtSeedGen: number[] = []

    const testVariants = createTestVariants(
      ({ a, seed }: { a: number; seed: number }) => {
        receivedSeeds.push(seed)
      },
    )

    await testVariants({ a: [1, 2, 3] })({
      log: false,
      getSeed: ({ tests }) => {
        testsAtSeedGen.push(tests)
        return tests * 100
      },
    })

    // Seeds generated for each test
    expect(testsAtSeedGen).toEqual([0, 1, 2])
    expect(receivedSeeds).toEqual([0, 100, 200])
  })

  it('getSeed: timeout, the callbacks, and the best error get the seed too', async () => {
    const seeds: unknown[] = []

    const result = await createTestVariants((_: { a: number }) => {
      throw new Error('error')
    })({ a: [1] })({
      log: false,
      getSeed: () => 'seed',
      timeout: ({ seed }) => {
        seeds.push(seed)
        return null
      },
      onStart: ({ args }) => {
        seeds.push(args.seed)
      },
      onEnd: ({ args }) => {
        seeds.push(args.seed)
      },
      onError: ({ args }) => {
        seeds.push(args.seed)
      },
      findBestError: { dontThrowIfError: true },
    })
    seeds.push(result.bestError?.args.seed)

    expect(seeds).toEqual(['seed', 'seed', 'seed', 'seed', 'seed'])
  })

  // endregion

  // region onStart, onEnd callbacks

  it('onStart, onEnd: called around each test with its args, index, and result or error', async () => {
    const error = new Error('error')

    async function checkEvents(
      test: (args: { a: number }) => void | Promise<void>,
      result: { iterationsSync: number; iterationsAsync: number },
    ): Promise<void> {
      const events: unknown[] = []

      await expect(
        createTestVariants(test)({ a: [1, 2, 3] })({
          log: false,
          onStart: event => {
            events.push(['onStart', event])
          },
          onEnd: event => {
            events.push(['onEnd', event])
          },
        }),
      ).rejects.toThrow(error)

      expect(events).toStrictEqual([
        ['onStart', { args: { a: 1 }, tests: 0 }],
        ['onEnd', { args: { a: 1 }, tests: 0, result }],
        ['onStart', { args: { a: 2 }, tests: 1 }],
        ['onEnd', { args: { a: 2 }, tests: 1, error }],
      ])
    }

    await checkEvents(
      ({ a }) => {
        if (a === 2) {
          throw error
        }
      },
      { iterationsSync: 1, iterationsAsync: 0 },
    )
    await checkEvents(
      async ({ a }) => {
        if (a === 2) {
          throw error
        }
      },
      { iterationsSync: 0, iterationsAsync: 1 },
    )
  })

  it('onEnd: an error of the callback ends the run, and the callback is called once per test', async () => {
    for (const testVariants of [
      createTestVariants((_: { a: number }) => {}),
      createTestVariants(async (_: { a: number }) => {}),
    ]) {
      const calls: number[] = []

      await expect(
        testVariants({ a: [1, 2] })({
          log: false,
          onEnd: ({ args }) => {
            calls.push(args.a)
            throw new Error('error of onEnd')
          },
        }),
      ).rejects.toThrow('error of onEnd')
      expect(calls).toEqual([1])
    }
  })

  it('onEnd: called once, with TimeoutError, for a test that ends after its interruption', async () => {
    const errors: unknown[] = []
    const clockInternal = new ClockMock()
    let testEnded = false

    const testVariants = createTestVariants(async (_: { a: number }) => {
      await delay(150, null, clockInternal)
      testEnded = true
    })

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants({ a: [1] })({
        log: false,
        timeout: 10,
        clockInternal,
        onEnd: ({ error }) => {
          errors.push(error)
        },
      }),
    )
    expect(caughtError).toBeInstanceOf(TimeoutError)
    expect(testEnded).toBe(false)

    await waitClockTimeMock(clockInternal.time)
    expect(testEnded).toBe(true)
    expect(errors).toEqual([expect.any(TimeoutError)])
  })

  // endregion

  // region onError callback

  it('onError: called with error details', async () => {
    const errors: { error: Error; args: { a: number }; tests: number }[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 3) throw new Error('error at 3')
    })

    await testVariants({ a: [1, 2, 3, 4, 5] })({
      log: false,
      onError: event => {
        errors.push({
          error: event.error,
          args: event.args as { a: number },
          tests: event.tests,
        })
      },
      findBestError: { dontThrowIfError: true },
    })

    expect(errors.length).toBeGreaterThan(0)
    expect(errors[0].args.a).toBe(3)
    expect(errors[0].error.message).toBe('error at 3')
    // README: "tests - number of tests run before the error"
    expect(errors[0].tests).toBe(2)
  })

  it('onEnd, onError: the error is thrown also when the callback aborts the run', async () => {
    async function checkAbort(
      name: 'onEnd' | 'onError',
      isAsync: boolean,
      parallel: number,
    ): Promise<void> {
      const abortController = new AbortControllerFast()

      const testVariants = createTestVariants(async () => {
        throw new Error('error of test')
      })

      function abort(): void {
        abortController.abort(new Error('aborted by user'))
      }

      await expect(
        testVariants({ a: [1, 2, 3] })({
          log: false,
          abortSignal: abortController.signal,
          parallel,
          [name]: isAsync
            ? () => new Promise<void>(r => setTimeout(r, 1)).then(abort)
            : abort,
        }),
      ).rejects.toThrow('error of test')
    }

    for (const name of ['onEnd', 'onError'] as const) {
      for (const isAsync of [false, true]) {
        for (const parallel of [1, 2]) {
          await checkAbort(name, isAsync, parallel)
        }
      }
    }
  })

  it('onStart, onEnd, onError: the run waits for the promises that they return', async () => {
    async function checkEvents(
      test: (args: { a: number }) => void | Promise<void>,
    ): Promise<void> {
      const events: string[] = []

      const testVariants = createTestVariants((args: { a: number }) => {
        events.push(`test ${args.a}`)
        return test(args)
      })

      await expect(
        testVariants({ a: [1, 2, 3] })({
          ...createAsyncCallbacks(events),
          log: {
            start: false,
            progress: false,
            modeChange: false,
            func: type => events.push(type),
          },
        }),
      ).rejects.toThrow('error of test')

      expect(events).toEqual([
        'onStart 1 starts',
        'onStart 1 ends',
        'test 1',
        'onEnd 1 starts',
        'onEnd 1 ends',
        'onStart 2 starts',
        'onStart 2 ends',
        'test 2',
        'error',
        'onEnd 2 starts',
        'onEnd 2 ends',
        'onError 2 starts',
        'onError 2 ends',
      ])
    }

    await checkEvents(({ a }) => {
      if (a === 2) {
        throw new Error('error of test')
      }
    })
    await checkEvents(async ({ a }) => {
      if (a === 2) {
        throw new Error('error of test')
      }
    })
  })

  it('onStart, onEnd, onError: in the parallel mode, the run waits for the promises of every variant', async () => {
    const events: string[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      events.push(`test ${a}`)
      if (a === 2) {
        throw new Error('error of test')
      }
    })

    await expect(
      testVariants({ a: [1, 2] })({
        ...createAsyncCallbacks(events),
        log: false,
        parallel: 2,
      }),
    ).rejects.toThrow('error of test')

    expect(events.filter(o => o.includes('1'))).toEqual([
      'onStart 1 starts',
      'onStart 1 ends',
      'test 1',
      'onEnd 1 starts',
      'onEnd 1 ends',
    ])
    expect(events.filter(o => o.includes('2'))).toEqual([
      'onStart 2 starts',
      'onStart 2 ends',
      'test 2',
      'onEnd 2 starts',
      'onEnd 2 ends',
      'onError 2 starts',
      'onError 2 ends',
    ])
  })

  it('onStart, onEnd, onError: a rejection of the promise that they return ends the run', async () => {
    async function checkRejection(
      name: 'onStart' | 'onEnd' | 'onError',
      parallel: number,
    ): Promise<number[]> {
      const calls: number[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (a === 2) {
          throw new Error('error of test')
        }
      })

      await expect(
        testVariants({ a: [1, 2, 3] })({
          log: false,
          parallel,
          [name]: async ({ args }: { args: { a: number } }) => {
            if (args.a === 2) {
              throw new Error(`error of ${name}`)
            }
          },
        }),
      ).rejects.toThrow(`error of ${name}`)
      return calls
    }

    expect(await checkRejection('onStart', 1)).toEqual([1])
    expect(await checkRejection('onEnd', 1)).toEqual([1, 2])
    expect(await checkRejection('onError', 1)).toEqual([1, 2])

    await checkRejection('onStart', 2)
    await checkRejection('onEnd', 2)
    await checkRejection('onError', 2)
  })

  it('onStart, onEnd, onError: with findBestError, an error that they throw counts as an error of the variant', async () => {
    async function checkError(
      name: 'onStart' | 'onEnd' | 'onError',
      isTestFailing: boolean,
      isAsync: boolean,
      parallel: number,
    ): Promise<void> {
      const calls: number[] = []
      const onErrorEvents: unknown[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        calls.push(a)
        if (isTestFailing && a > 1) {
          throw new Error('error of test')
        }
      })

      const { bestError } = await testVariants({ a: [1, 2, 3] })({
        log: false,
        parallel,
        iterationModes: [{ mode: 'backward' }],
        findBestError: { dontThrowIfError: true },
        onError: event => {
          onErrorEvents.push(event)
        },
        [name]: ({ args }: VariantEvent) => {
          if (args.a === 1) {
            return
          }
          const error = new Error(`error of ${name} for ${args.a}`)
          if (isAsync) {
            return Promise.reject(error)
          }
          throw error
        },
      })

      // The search goes on after each error, and the callback fails for the variants 3 and 2
      expect(calls).toEqual(name === 'onStart' ? [1] : [3, 2, 1])
      expect(bestError).toEqual({
        error: new Error(`error of ${name} for 2`),
        args: { a: 2 },
        tests: 1,
      })
      expect(onErrorEvents).toEqual([])
    }

    for (const isAsync of [false, true]) {
      for (const parallel of [1, 2]) {
        await checkError('onStart', false, isAsync, parallel)
        await checkError('onEnd', false, isAsync, parallel)
        await checkError('onEnd', true, isAsync, parallel)
        await checkError('onError', true, isAsync, parallel)
      }
    }
  })

  it('onStart, onEnd: the time of the promises that they return is no part of timeout', async () => {
    const calls: number[] = []
    const clockInternal = new ClockMock()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
    })

    const { caughtError } = await runWithClock(clockInternal, () =>
      testVariants({ a: [1, 2] })({
        log: false,
        timeout: 10,
        clockInternal,
        onStart: () => delay(30, null, clockInternal),
        onEnd: () => delay(30, null, clockInternal),
      }),
    )
    expect(caughtError).toBeNull()
    expect(calls).toEqual([1, 2])
  })

  // endregion

  // region onModeChange callback

  it('onModeChange: called with mode details at each switch', async () => {
    const changes: ModeChangeEvent[] = []

    const testVariants = createTestVariants(() => {})

    // Use global limitTests to stop after exactly one round
    await testVariants({ a: [1, 2, 3] })({
      log: false,
      limitTests: 3, // 2 + 1 = 3 tests total
      onModeChange: event => {
        changes.push({ ...event })
      },
      iterationModes: [
        { mode: 'forward', limitTests: 2 },
        { mode: 'backward', limitTests: 1 },
      ],
    })

    expect(changes.length).toBe(2)
    expect(changes[0].mode.mode).toBe('forward')
    expect(changes[0].modeIndex).toBe(0)
    expect(changes[0].tests).toBe(0)
    expect(changes[1].mode.mode).toBe('backward')
    expect(changes[1].modeIndex).toBe(1)
    expect(changes[1].tests).toBe(2)
  })

  it('onModeChange: not called after the last turn of the run', async () => {
    for (const parallel of [1, 2]) {
      const events: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        events.push(`test ${a}`)
      })

      await testVariants({ a: [1, 2] })({
        log: false,
        parallel,
        onModeChange: ({ mode }) => {
          events.push(mode.mode)
        },
        iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
      })

      expect(events).toEqual([
        'forward',
        'test 1',
        'test 2',
        'backward',
        'test 2',
        'test 1',
      ])
    }
  })

  it('onModeChange: called before the template functions and getSeed give the first variant of the new mode', async () => {
    for (const parallel of [1, 2]) {
      for (const isAsync of [false, true]) {
        const events: string[] = []

        const testVariants = createTestVariants(({ a }: { a: number }) => {
          events.push(`test ${a}`)
        })

        await testVariants({
          a: () => {
            events.push('template')
            return [1, 2]
          },
        })({
          log: false,
          parallel,
          limitTests: 2, // 1 + 1 = 2 tests total
          getSeed: () => {
            events.push('getSeed')
          },
          onModeChange: ({ mode }) => {
            if (isAsync) {
              return Promise.resolve().then(() => {
                events.push(mode.mode)
              })
            }
            events.push(mode.mode)
          },
          iterationModes: [
            { mode: 'forward', limitTests: 1 },
            { mode: 'backward', limitTests: 1 },
          ],
        })

        expect(events).toEqual([
          'forward',
          'template',
          'getSeed',
          'test 1',
          'backward',
          'template',
          'getSeed',
          'test 2',
        ])
      }
    }
  })

  it('onModeChange: the run waits for the promises that it returns', async () => {
    for (const parallel of [1, 2]) {
      const events: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        events.push(`test ${a}`)
      })

      await testVariants({ a: [1, 2] })({
        log: false,
        parallel,
        limitTests: 4, // 2 + 0 + 2 = 4 tests total
        onModeChange: async ({ mode, tests }) => {
          events.push(`${mode.mode} ${tests} starts`)
          await new Promise(r => setTimeout(r, 1))
          events.push(`${mode.mode} ${tests} ends`)
        },
        iterationModes: [
          { mode: 'forward' },
          { mode: 'random', limitTests: 0 },
          { mode: 'backward' },
        ],
      })

      expect(events).toEqual([
        'forward 0 starts',
        'forward 0 ends',
        'test 1',
        'test 2',
        'random 2 starts',
        'random 2 ends',
        'backward 2 starts',
        'backward 2 ends',
        'test 2',
        'test 1',
      ])
    }
  })

  it('onModeChange: no call of the callback outlives the run', async () => {
    for (const parallel of [1, 2]) {
      let running = 0

      const testVariants = createTestVariants(() => {})

      await testVariants({ a: [1, 2] })({
        log: false,
        parallel,
        onModeChange: async () => {
          running++
          await new Promise(r => setTimeout(r, 1))
          running--
        },
      })

      expect(running).toBe(0)
    }
  })

  it('onModeChange: a rejection of the promise that it returns ends the run, also with findBestError', async () => {
    for (const findBestError of [null, { dontThrowIfError: true }]) {
      for (const parallel of [1, 2]) {
        const calls: number[] = []

        const testVariants = createTestVariants(({ a }: { a: number }) => {
          calls.push(a)
        })

        await expect(
          testVariants({ a: [1, 2] })({
            log: false,
            parallel,
            findBestError,
            onModeChange: async ({ modeIndex }) => {
              if (modeIndex === 1) {
                throw new Error('error of onModeChange')
              }
            },
            iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
          }),
        ).rejects.toThrow('error of onModeChange')
        expect(calls).toEqual([1, 2])
      }
    }
  })

  it('onModeChange: not called again after abortSignal aborts in it', async () => {
    for (const parallel of [1, 2]) {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const events: string[] = []

      const testVariants = createTestVariants(({ a }: { a: number }) => {
        events.push(`test ${a}`)
      })

      await expect(
        testVariants({ a: [1, 2] })({
          log: false,
          abortSignal: abortController.signal,
          parallel,
          onModeChange: ({ mode }) => {
            events.push(mode.mode)
            abortController.abort(reason)
          },
          iterationModes: [
            { mode: 'forward', limitTests: 0 },
            { mode: 'backward' },
          ],
        }),
      ).rejects.toBe(reason)

      expect(events).toEqual(['forward'])
    }
  })

  it('onModeChange: not called after a template function has aborted the run', async () => {
    for (const parallel of [1, 2]) {
      const abortController = new AbortControllerFast()
      const reason = new Error('aborted by user')
      const events: string[] = []

      const testVariants = createTestVariants(
        ({ a }: { a: number; b: number }) => {
          events.push(`test ${a}`)
        },
      )

      await expect(
        testVariants({
          a: [1, 2],
          b: ({ a }) => {
            if (a === 1) {
              return [1]
            }
            // Now the search finds no variant, so the turn of the mode ends too
            abortController.abort(reason)
            return []
          },
        })({
          log: false,
          abortSignal: abortController.signal,
          parallel,
          onModeChange: ({ mode }) => {
            events.push(mode.mode)
          },
          iterationModes: [{ mode: 'forward' }, { mode: 'backward' }],
        }),
      ).rejects.toBe(reason)

      expect(events).toEqual(['forward', 'test 1'])
    }
  })

  // endregion

  // region clock

  it('clock: the test gets the clock of the run, and clockReal by default', async () => {
    async function getClockOfTest(
      options: TestVariantsRunOptions<{ a: number }>,
    ): Promise<IClock | undefined> {
      let clockOfTest: IClock | undefined
      const testVariants = createTestVariants((_: { a: number }, { clock }) => {
        clockOfTest = clock
      })
      await testVariants({ a: [1] })({ log: false, ...options })
      return clockOfTest
    }

    const clock = new ClockMock()
    expect(await getClockOfTest({ clock })).toBe(clock)
    // With a timeout, the library creates the options of the test in another place
    expect(await getClockOfTest({ clock, timeout: 1000 })).toBe(clock)
    expect(await getClockOfTest({})).toBe(clockReal)
    expect(await getClockOfTest({ clock: null })).toBe(clockReal)
  })

  it('clockInternal: measures timeout', async () => {
    const clockInternal = new ClockMock()

    const testVariants = createTestVariants(() => {
      clockInternal.time.addValue(20)
    })

    await expect(
      testVariants({ a: [1] })({ log: false, timeout: 10, clockInternal }),
    ).rejects.toThrow(TimeoutError)
  })

  it('limitTime: a jump of the system date does not end the run', async () => {
    expect(await runWithDateJumps({ limitTime: 60 * 1000 })).toEqual([1, 2, 3])
  })

  it('limitTime: no test starts when the limit is reached while the run waits for other events', async () => {
    const clockInternal = new ClockMock()
    let tests = 0

    const testVariants = createTestVariants((_: { a: number }) => {
      tests++
      clockInternal.time.addValue(1)
      // Another run can work for this long while this one waits
      void waitMicrotasks().then(() => {
        clockInternal.time.addValue(100)
      })
    })
    await testVariants({ a: [1, 2] })({
      log: false,
      yieldInterval: 1,
      limitTime: 100,
      clockInternal,
    })

    expect(tests).toBe(1)
  })

  it('timeout: a jump of the system date does not interrupt a test', async () => {
    expect(await runWithDateJumps({ timeout: 60 * 1000 })).toEqual([1, 2, 3])
  })

  // endregion

  // region Result structure

  it('result.iterations: total count including test return values', async () => {
    const testVariants = createTestVariants(() => {
      return { iterationsAsync: 2, iterationsSync: 3 }
    })

    const result = await testVariants({ a: [1, 2, 3] })({ log: false })

    // 3 variants * (2 + 3) = 15
    expect(result.iterations).toBe(15)
  })

  it('result.bestError: null when no errors', async () => {
    const testVariants = createTestVariants(() => {})

    const result = await testVariants({ a: [1, 2, 3] })({
      log: false,
      findBestError: { dontThrowIfError: true },
    })

    expect(result.bestError).toBeNull()
  })

  it('result.bestError: contains error info when error occurred', async () => {
    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) throw new Error('error')
    })

    const result = await testVariants({ a: [1, 2, 3] })({
      log: false,
      findBestError: { dontThrowIfError: true },
    })

    // README: "tests - number of tests run before the error"
    // Error at a=2 means 1 test (a=1) ran before
    expect(result.bestError).toEqual({
      error: expect.any(Error),
      args: { a: 2 },
      tests: 1,
    })
  })

  // endregion

  // region timeout

  it('timeout: async test exceeding timeout throws TimeoutError', async () => {
    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      await new Promise(r => setTimeout(r, a))
    })

    await expect(
      testVariants({ a: [500] })({
        log: false,
        timeout: 100,
      }),
    ).rejects.toThrow('timeout')
  })

  it('timeout: async test completing before timeout succeeds', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      await new Promise(r => setTimeout(r, 10))
      calls.push(a)
    })

    await testVariants({ a: [1, 2, 3] })({
      log: false,
      timeout: 5000,
    })

    expect(calls).toEqual([1, 2, 3])
  })

  it('timeout: function form receives args and returns per-variant timeout', async () => {
    const errors: number[] = []

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      await new Promise(r => setTimeout(r, 200))
    })

    await testVariants({ a: [1, 2] })({
      log: false,
      timeout: ({ a }) => (a === 1 ? 100 : 5000),
      onError: event => {
        errors.push((event.args as { a: number }).a)
      },
      findBestError: { dontThrowIfError: true },
    })

    expect(errors).toContain(1)
  })

  it('timeout: async test that blocks the thread longer than timeout before its first await throws TimeoutError', async () => {
    const testVariants = createTestVariants(async () => {
      blockThread(20)
      await new Promise(r => setTimeout(r, 10))
      throw new Error('error after timeout')
    })

    await expect(
      testVariants({ a: [1] })({
        log: false,
        timeout: 10,
      }),
    ).rejects.toThrow(TimeoutError)

    // The test rejects now, vitest fails when nothing handles this rejection
    await new Promise(r => setTimeout(r, 30))
  })

  it('timeout: interrupts a variant that runs after a variant that blocked the thread', async () => {
    let completed = false

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      if (a === 2) {
        blockThread(20)
      }
      await new Promise(r => setTimeout(r, 500))
      if (a === 1) {
        completed = true
      }
    })

    const result = await testVariants({ a: [1, 2] })({
      log: false,
      timeout: 10,
      // With findBestError, only the variants before the failed one run after it
      iterationModes: [{ mode: 'backward' }],
      findBestError: { dontThrowIfError: true },
    })

    expect(completed).toBe(false)
    expect(result.bestError?.args).toEqual({ a: 1 })
    expect(result.bestError?.error).toBeInstanceOf(TimeoutError)
  })

  it('timeout: async test that ends by itself after timeout throws TimeoutError', async () => {
    const testVariantsWait = createTestVariants(async () => {
      await new Promise(r => setTimeout(r, 50))
    })
    const testVariantsBlock = createTestVariants(async () => {
      blockThread(20)
    })

    await expect(
      testVariantsWait({ a: [1] })({ log: false, timeout: 10 }),
    ).rejects.toThrow(TimeoutError)
    await expect(
      testVariantsBlock({ a: [1] })({ log: false, timeout: 10 }),
    ).rejects.toThrow(TimeoutError)
  })

  it('timeout: test that fails with an error of its own on the abort throws TimeoutError', async () => {
    const testVariants = createTestVariants(
      (_: { a: number }, { abortSignal }) =>
        new Promise<void>((_resolve, reject) => {
          abortSignal.subscribe(() => reject(new Error('cancelled')))
        }),
    )

    await expect(
      testVariants({ a: [1] })({ log: false, timeout: 10 }),
    ).rejects.toThrow(TimeoutError)
  })

  it('timeout: null, undefined, and 0 mean no timeout, also from function form', async () => {
    const run = createTestVariants((_: { a: number }) => delay(10))({ a: [1] })

    for (const timeout of [null, undefined, 0]) {
      expect(await run({ log: false, timeout })).toMatchObject({
        iterations: 1,
      })
      expect(await run({ log: false, timeout: () => timeout })).toMatchObject({
        iterations: 1,
      })
    }
  })

  it('timeout: sync test completing within timeout succeeds', async () => {
    const calls: number[] = []
    const clockInternal = new ClockMock()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clockInternal.time.addValue(10)
    })

    await testVariants({ a: [1, 2, 3] })({
      log: false,
      timeout: 10,
      clockInternal,
    })

    expect(calls).toEqual([1, 2, 3])
  })

  it('timeout: sync test exceeding timeout throws TimeoutError', async () => {
    const calls: number[] = []
    const clockInternal = new ClockMock()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clockInternal.time.addValue(a === 2 ? 11 : 10)
    })

    await expect(
      testVariants({ a: [1, 2, 3] })({
        log: false,
        timeout: 10,
        clockInternal,
      }),
    ).rejects.toThrow(TimeoutError)
    expect(calls).toEqual([1, 2])
  })

  it('timeout: an error of its function counts as an error of the test', async () => {
    const messages: string[] = []
    const events: string[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      events.push(`test ${a}`)
    })

    await expect(
      testVariants({ a: [1, 2] })({
        log: createErrorLog(messages),
        timeout: ({ a }) => {
          if (a === 2) {
            throw new Error('error of timeout')
          }
          return null
        },
        onEnd: ({ args, error }) => {
          events.push(`onEnd ${args.a} ${error?.message}`)
        },
        onError: ({ args, error }) => {
          events.push(`onError ${args.a} ${error.message}`)
        },
      }),
    ).rejects.toThrow('error of timeout')

    expect(events).toEqual([
      'test 1',
      'onEnd 1 undefined',
      'onEnd 2 error of timeout',
      'onError 2 error of timeout',
    ])
    expect(messages).toEqual([
      '[test-variants] error variant: {"a":2}\ntests: 1\n"error of timeout"',
    ])
  })

  // endregion

  // region Debug mode

  it('debug mode: a pause on an error repeats the variant up to 5 times, then the first error is thrown', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) {
        clock.time.isStalled = true
        throw new Error(`error in call ${calls.length}`)
      }
    })

    await expect(
      testVariants({ a: [1, 2, 3] })({
        log: false,
        clockInternal: clock,
      }),
    ).rejects.toThrow('error in call 2')

    expect(calls).toEqual([1, 2, 2, 2, 2, 2, 2])
  })

  it('debug mode: the error is thrown also when a repeat of the variant passes', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clock.time.isStalled = calls.length === 2
      if (calls.length === 2) {
        throw new Error('error in call 2')
      }
    })

    await expect(
      testVariants({ a: [1, 2, 3] })({
        log: false,
        clockInternal: clock,
      }),
    ).rejects.toThrow('error in call 2')

    expect(calls).toEqual([1, 2, 2])
  })

  it('debug mode: findBestError returns the error whose variant passes when it repeats', async () => {
    let calls = 0
    const clock = new ClockStalled()

    const testVariants = createTestVariants(async (_: { a: number }) => {
      calls++
      clock.time.isStalled = calls === 2
      if (calls === 2) {
        throw new Error('error in call 2')
      }
    })

    const result = await testVariants({ a: [1, 2, 3] })({
      log: false,
      clockInternal: clock,
      findBestError: { dontThrowIfError: true },
    })

    expect(result.bestError).toEqual({
      error: new Error('error in call 2'),
      args: { a: 2 },
      tests: 1,
    })
  })

  it('pauseDebuggerOnError: false never repeats the variant', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) {
        clock.time.isStalled = true
        throw new Error('error')
      }
    })

    await expect(
      testVariants({ a: [1, 2, 3] })({
        log: false,
        clockInternal: clock,
        pauseDebuggerOnError: false,
      }),
    ).rejects.toThrow('error')

    expect(calls).toEqual([1, 2])
  })

  it('debug mode: repeats are logged exclusively with log.debug', async () => {
    async function getLogTypes(debug: boolean): Promise<TestVariantsLogType[]> {
      const logTypes: TestVariantsLogType[] = []
      const clock = new ClockStalled()

      const testVariants = createTestVariants(() => {
        clock.time.isStalled = true
        throw new Error('error')
      })

      await expect(
        testVariants({ a: [1] })({
          log: {
            start: false,
            progress: false,
            modeChange: false,
            debug,
            func: type => logTypes.push(type),
          },
          clockInternal: clock,
        }),
      ).rejects.toThrow('error')

      return logTypes
    }

    expect(await getLogTypes(false)).toEqual(['error'])
    expect(await getLogTypes(true)).toEqual([
      'error',
      'debug',
      'debug',
      'debug',
      'debug',
      'debug',
    ])
  })

  it('debug mode: with parallel, no other variant starts while the failed one repeats', async () => {
    const calls: number[] = []
    const clock = new ClockStalled()
    let endVariant2!: () => void

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) {
        await new Promise<void>(r => {
          endVariant2 = r
        })
        return
      }
      if (calls.length === 4) {
        // Variant 2 frees its slot during the second repeat of variant 1
        endVariant2()
      }
      await new Promise(r => setTimeout(r, 1))
      clock.time.isStalled = true
      throw new Error('error')
    })

    await expect(
      testVariants({ a: [1, 2, 3, 4] })({
        log: false,
        clockInternal: clock,
        parallel: 2,
      }),
    ).rejects.toThrow('error')

    expect(calls).toEqual([1, 2, 1, 1, 1, 1, 1])
  })

  it('debug mode: after the repeats the other variants run in parallel again', async () => {
    let failures = 0
    let concurrent = 0
    let concurrentMax = 0
    const clock = new ClockStalled()

    const testVariants = createTestVariants(async ({ a }: { a: number }) => {
      clock.time.isStalled = false
      if (a === 6) {
        await new Promise(r => setTimeout(r, 1))
        failures++
        clock.time.isStalled = true
        throw new Error('error')
      }

      const isAfterRepeats = failures === 6
      if (isAfterRepeats) {
        concurrent++
        concurrentMax = Math.max(concurrentMax, concurrent)
      }
      await new Promise(r => setTimeout(r, 5))
      if (isAfterRepeats) {
        concurrent--
      }
    })

    await testVariants({ a: [1, 2, 3, 4, 5, 6] })({
      log: false,
      clockInternal: clock,
      parallel: 2,
      iterationModes: [{ mode: 'backward' }],
      findBestError: { dontThrowIfError: true },
    })

    expect(concurrentMax).toBe(2)
  })

  it('debug mode: abortSignal ends the repeats, and the error is thrown', async () => {
    const abortController = new AbortControllerFast()
    const calls: number[] = []
    const clock = new ClockStalled()

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      clock.time.isStalled = true
      if (calls.length === 3) {
        abortController.abort(new Error('aborted by user'))
      }
      throw new Error('error')
    })

    await expect(
      testVariants({ a: [1, 2] })({
        log: false,
        abortSignal: abortController.signal,
        clockInternal: clock,
      }),
    ).rejects.toThrow('error')

    expect(calls).toEqual([1, 1, 1])
  })

  // endregion

  // region Sync mode optimization

  it('sync tests execute synchronously (no await overhead)', async () => {
    const calls: number[] = []

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      // Sync test - no Promise returned
    })

    await testVariants({ a: [1, 2, 3] })({ log: false })

    // All calls completed
    expect(calls).toEqual([1, 2, 3])
  })

  // endregion
})

/** Creates log options that add the messages about errors to the given ones */
function createErrorLog(messages: string[]): TestVariantsLogOptions {
  return {
    func: (type, message) => {
      if (type === 'error') {
        messages.push(message)
      }
    },
    // JSON with the message alone in place of an error, because the stacks differ between browsers
    format: obj =>
      JSON.stringify(obj, (_key, value) =>
        value instanceof Error ? value.message : value,
      ),
  }
}

/** Holds the thread for the given milliseconds, as a long synchronous calculation does */
function blockThread(time: number): void {
  const dateStart = Date.now()
  while (Date.now() - dateStart < time) {
    // The loop only waits
  }
}

/** Runs three variants, and returns those that ran. The system date jumps one hour forward during each of them */
async function runWithDateJumps(
  options: TestVariantsRunOptions<{ a: number }>,
): Promise<number[]> {
  const calls: number[] = []
  const dateNow = vi.spyOn(Date, 'now')
  const testVariants = createTestVariants(({ a }: { a: number }) => {
    calls.push(a)
    dateNow.mockReturnValue(Date.now() + 60 * 60 * 1000)
  })
  try {
    await testVariants({ a: [1, 2, 3] })({ log: false, ...options })
  } finally {
    dateNow.mockRestore()
  }
  return calls
}

type VariantEvent = { args: { a: number } }

/** Creates callbacks that add an event when they are called, and one when the promise that they return ends */
function createAsyncCallbacks(events: string[]) {
  async function addEvents(name: string, event: VariantEvent): Promise<void> {
    events.push(`${name} ${event.args.a} starts`)
    await new Promise(r => setTimeout(r, 1))
    events.push(`${name} ${event.args.a} ends`)
  }

  return {
    onStart: (event: VariantEvent) => addEvents('onStart', event),
    onEnd: (event: VariantEvent) => addEvents('onEnd', event),
    onError: (event: VariantEvent) => addEvents('onError', event),
  }
}
