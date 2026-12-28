import type { Obj } from '@flemist/simple-utils'
import type { TestVariantsTemplates } from './iterator/types'
import { getMemoryUsage } from './log/getMemoryUsage'
import { createRunState } from './run/createRunState'
import { resolveRunOptions } from './run/resolveRunOptions'
import type { CreateSaveErrorVariantsStore } from './run/types'
import { createTestRun } from './createTestRun'
import { VariantsIterator } from './iterator/VariantsIterator'
import { testVariantsRun } from './testVariantsRun'
import type { TestVariantsSetArgs, TestVariantsTest } from './types'

export function createTestVariants<Args extends Obj>(
  test: TestVariantsTest<Args>,
): TestVariantsSetArgs<Args> {
  return createTestVariantsWithStore(test, null)
}

/**
 * Like createTestVariants, but with a store for the option saveErrorVariants. Without createSaveErrorVariantsStore, this
 * option does nothing
 */
export function createTestVariantsWithStore<Args extends Obj>(
  test: TestVariantsTest<Args>,
  createSaveErrorVariantsStore: CreateSaveErrorVariantsStore | null,
): TestVariantsSetArgs<Args> {
  return function testVariantsArgs(args) {
    return async function testVariantsCall(optionsOrNull) {
      const options = optionsOrNull ?? {}
      const optionsResolved = resolveRunOptions(
        options,
        createSaveErrorVariantsStore,
      )
      const { logOptions, clockInternal, findBestError } = optionsResolved
      const state = createRunState(clockInternal, getMemoryUsage())

      const testRun = createTestRun<Args>(test, {
        onStart: options.onStart,
        onEnd: options.onEnd,
        onError: options.onError,
        log: logOptions,
        pauseDebuggerOnError: options.pauseDebuggerOnError,
        timeout: options.timeout,
        state,
        clockInternal,
      })

      const variantsIterator = new VariantsIterator<Args>({
        // The templates can have more args than the test function declares
        templates: args as TestVariantsTemplates<Args>,
        equals: findBestError?.equals,
        limitArgOnError: findBestError?.limitArgOnError,
        includeErrorVariant: findBestError?.includeErrorVariant,
        iterationModes: options.iterationModes,
        cycles: options.cycles,
        limitTests: options.limitTests,
        limitTime: options.limitTime,
        getSeed: options.getSeed,
        clockInternal,
      })

      return testVariantsRun(testRun, variantsIterator, state, optionsResolved)
    }
  }
}

/*
const testVariants = createTestVariants((args: { x: number; y: string }) => {})
const result = testVariants({
  x: [1, 2, 3],
  y: ['a', 'b'],
  z: [true, false],
  seed: [42],
  f: ({ x, y, z, seed }) => [[x, y, z, seed]],
})()
*/
