import { inspect } from 'util'
import { describe, it } from 'vitest'
import { calcPerformanceAsync } from 'rdtsc/node'
import { createTestVariants } from './createTestVariants'
import type { TestVariantsRunOptions, TestVariantsTest } from './types'

type Args = { a: number; b: number; c: number }

describe('createTestVariants perf', () => {
  // The time is measured in steps of a counter, and each run waits once for other events. Each measured function runs a
  // thousand tests, beside which a step and this wait are short
  const VALUES = Array.from({ length: 10 }, (_, i) => i)
  // The log is on by default, and the time that its function takes belongs to the user
  const LOG = { func() {} }

  function createRun(
    test: TestVariantsTest<Args>,
    options: TestVariantsRunOptions<Args>,
  ) {
    const run = createTestVariants(test)
    return async () => {
      const { iterations } = await run(
        { a: VALUES, b: VALUES, c: VALUES },
        options,
      )
      return iterations
    }
  }

  function testSync() {}

  async function testAsync() {}

  it('whole runs: sync tests with and without the log, and async tests, also ten at a time', async () => {
    const result = await calcPerformanceAsync({
      time: 5000,
      timeGc: 1000,
      funcs: [
        () => {},
        createRun(testSync, { log: LOG }),
        createRun(testSync, { log: false }),
        createRun(testAsync, { log: LOG }),
        createRun(testAsync, { log: LOG, parallel: 10 }),
      ],
    })
    console.log(
      '[test][createTestVariants] measured whole runs' +
        `\nresult:\n${inspect(result, { depth: null })}\n`,
    )
    // The results on one computer for each function after the empty one, the mean of 3 processes +/- its 95% interval. The
    // intervals of the bytes are wide, because some processes allocate about 56 bytes more for each test than others:
    // cycles.absoluteDiff: [813847 +/- 106897, 789686 +/- 112693, 1399838 +/- 21836, 1521886 +/- 54325]
    // gc.allocatedBytes.absoluteDiff: [486261 +/- 80278, 484659 +/- 80439, 1190925 +/- 79659, 1361760 +/- 80083]
  })
})
