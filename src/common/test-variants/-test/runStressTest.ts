import { getRandomSeed } from '@flemist/simple-utils'
import { log } from './helpers/log'
import { testVariants } from './variants'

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
  await testVariants({
    argType: ['static', 'dynamic', null],
    retriesToErrorMax: [0, 1, 2],
    argValueType: ['primitive', 'object', null],
    modeType: ['forward', 'backward', 'random', null],
    modesCountMax: [1, 2, 3],
    modeCyclesMax: [0, 1, 2],
    modeAttemptsMax: [0, 1, 2],
    findBestError: [false, true, null],
    withEquals: ({ findBestError }) =>
      findBestError !== false ? [false, true, null] : [false],
    includeErrorVariant: ({ findBestError }) =>
      findBestError !== false ? [false, true, null] : [false],
    limitArgOnError: ({ findBestError }) =>
      findBestError !== false ? [false, true, 'func', null] : [false],
    dontThrowIfError: ({ findBestError }) =>
      findBestError !== false ? [false, true, null] : [true],
    completionCounts: [0, 1, 2],
    withSeed: [false, true, null],
    attemptsPerVariantMax: [0, 1, 2],
    argsCountMax: [0, 1, 2, 3],
    argValuesCountMax: [0, 1, 2],
    argValueMax: [1, 5],
    parallel: [false, 1, 4, 8, true, null],
    errorVariantIndex: ['none', 0, 'last', 'after-last', null],
    async: [false, true, null],
    withDelay: [false, true, null],
    withLog: [false, true, null],
  })({
    limitTime: options?.limitTime,
    // __getStressTestLogLast should give the messages of this run too, because they hold the args of a failed variant
    log: { func: (_, message) => log(message) },
    getSeed: getRandomSeed,
    cycles: 1e9,
    findBestError: {
      limitArgOnError: true,
    },
    saveErrorVariants: {
      dir: 'tmp/test/createTestVariants/variants',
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
      },
    ],
    parallel: 1,
  })
}
