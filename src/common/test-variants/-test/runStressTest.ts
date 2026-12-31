import { getRandomSeed } from '@flemist/simple-utils'
import { log } from './helpers/log'
import { testVariants } from './testVariants'

export type RunStressTestOptions = {
  /** How long the run looks for errors, in milliseconds. By default it never ends by itself */
  limitTime?: null | number
  /**
   * With true, the run goes on after a saved variant that fails, and looks for a smaller one.
   * By default, such a variant ends the run
   */
  useToFindBestError?: null | boolean
}

/** Runs createTestVariants with random templates and options, and checks the behavior of every run */
export async function runStressTest(
  options?: null | RunStressTestOptions,
): Promise<void> {
  // The maximum of a count of args, values, modes, cycles, or attempts is never 0. generateCount picks 0 for any of them,
  // but rarely, because a run with such a count mostly makes no test
  await testVariants(
    {
      argType: ['static', 'dynamic', null],
      retriesToErrorMax: [0, 1, 2],
      argValueType: ['primitive', 'plain', 'instance', null],
      withNewObjects: ({ argType, argValueType }) =>
        argType === 'static' || argValueType === 'primitive'
          ? [false]
          : [false, true, null],
      withEquals: [false, true, null],
      modeType: ['forward', 'backward', 'random', null],
      modesCountMax: [1, 2, 3],
      modeCyclesMax: [1, 2],
      modeAttemptsMax: [1, 2, 3],
      withTimeLimits: [false, true, null],
      findBestError: [false, true, null],
      includeErrorVariant: ({ findBestError }) =>
        findBestError === false ? [false] : [false, true, null],
      limitArgOnError: ({ findBestError }) =>
        findBestError === false ? [false] : [false, true, 'func', null],
      dontThrowIfError: ({ findBestError }) =>
        findBestError === false ? [true] : [false, true, null],
      cyclesMax: [1, 2],
      withSeed: [false, true, null],
      argsCountMax: [1, 2, 3],
      argValuesCountMax: [1, 2, 3],
      parallel: [false, 1, 4, 8, true, null],
      sequentialOnError: ({ parallel }) =>
        parallel === false || parallel === 1 ? [false] : [false, true, null],
      errorVariantIndex: ['none', 0, 'last', null],
      errorVariantsCountMax: ({ errorVariantIndex }) =>
        errorVariantIndex === 'none' ? [1] : [1, 2, 3],
      withSavedVariants: [false, true, null],
      savedVariantsCountMax: ({ withSavedVariants }) =>
        withSavedVariants === false ? [1] : [1, 2, 3],
      savedAttemptsMax: ({ withSavedVariants }) =>
        withSavedVariants === false ? [1] : [1, 2, 3],
      useToFindBestError: ({ withSavedVariants }) =>
        withSavedVariants === false ? [false] : [false, true, null],
      extendTemplates: ({ withSavedVariants }) =>
        withSavedVariants === false ? [false] : [false, true, null],
      withSavedArgsChange: ({ withSavedVariants }) =>
        withSavedVariants === false ? [false] : [false, true, null],
      withOnStart: [false, true, null],
      withOnEnd: [false, true, null],
      asyncCallbacks: [false, true, null],
      lastingCallbacks: ({ asyncCallbacks }) =>
        asyncCallbacks === false ? [false] : [false, true, null],
      withCallbackErrors: [false, true, null],
      withDebugger: [false, true, null],
      async: [false, true, null],
      withDelay: [false, true, null],
      testDurationsCountMax: ({ withDelay }) =>
        withDelay === false ? [1] : [1, 2, 3],
      withTimeout: [false, true, null],
      withAbort: [false, true, null],
      abortableTests: [false, true, null],
      withLog: [false, true, null],
    },
    {
      limitTime: options?.limitTime,
      // __getStressTestLogLast should give the messages of this run too, because they hold the args of a failed variant
      log: { func: (_, message) => log(message) },
      getSeed: getRandomSeed,
      cycles: 1e9,
      findBestError: {
        limitArgOnError: true,
      },
      saveErrorVariants: {
        // The date of the last change of the generators, with a number for a second change on one day. A saved variant holds the
        // args with a seed, from which changed generators make another case. So with such a change, begin a new folder
        dir: 'tmp/test/runStressTest/variants-2026-12-31-4',
        attemptsPerVariant: 10,
        useToFindBestError: options?.useToFindBestError,
      },
      iterationModes: [
        {
          mode: 'forward',
          limitTests: 10,
        },
        {
          mode: 'random',
          limitTests: 100,
          nearBestError: true,
        },
      ],
      parallel: 1,
    },
  )
}
