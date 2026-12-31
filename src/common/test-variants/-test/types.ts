import type {
  FindBestErrorOptions,
  SavedVariant,
  TestVariantsLogOptions,
  TestVariantsRunOptions,
} from '../types'

/** What the log of a run shows. The generators never give true for progress, which means its default */
export type LogOptions = Omit<TestVariantsLogOptions, 'func' | 'format'> & {
  progress?: null | false | number
}

/** The options of a run. The generators never give a boolean for findBestError, but the options that it stands for */
export type RunOptions = TestVariantsRunOptions<TestArgs> & {
  findBestError?: null | FindBestErrorOptions
}

export type ObjectValue = {
  value: number
}
export type TemplateValue = number | ObjectValue
export type TemplateArray = readonly TemplateValue[]
export type TestArgs = Record<string, TemplateValue>
/** Gets the args before its own alone */
export type TemplateFunc = (args: TestArgs) => TemplateArray
export type Template = Record<string, TemplateArray | TemplateFunc>
export type SavedVariantIndexed = SavedVariant<TestArgs> & {
  /** The index of the variant among those of the run. It is -1 if the templates do not give it, and then the run skips it */
  variantIndex: number
}
/**
 * What happens to a test, in this order. A run can lack onStart and onEnd. The save of the variant and onError come only
 * after an error. If a callback fails a test that has not failed itself, only the save comes after it. The step `repeat` holds
 * all repeats of a failed test while a user stays in the debugger. Each of them is a test with an index and steps of its own
 */
export type TestStep =
  'onStart' | 'test' | 'save' | 'onEnd' | 'onError' | 'repeat'

/** A test that the run counts as a running one */
export type RunningTest = {
  /** The index of the test */
  tests: number
  /** If it is false, the run may have given the test up at this very moment, which nothing shows */
  isCertain: boolean
}
export type StressTestArgs = {
  argType: 'static' | 'dynamic' | null
  /** Whether the values are numbers, plain objects, or objects of a class. With null, each of them is one of these */
  argValueType: 'primitive' | 'plain' | 'instance' | null
  /** Whether a template function makes its objects anew at each call. With null, some of them do */
  withNewObjects: boolean | null
  argsCountMax: number
  argValuesCountMax: number
  /** The first of the variants that fail, or 'none' when none does. With null, it is a random one */
  errorVariantIndex: 'none' | 0 | 'last' | null
  errorVariantsCountMax: number
  retriesToErrorMax: number
  /** Whether a run begins with saved variants, and saves the variants of its errors */
  withSavedVariants: boolean | null
  savedVariantsCountMax: number
  savedAttemptsMax: number
  useToFindBestError: boolean | null
  extendTemplates: boolean | null
  /** Whether the store can give back other args than the run saves. With null, that of some runs can */
  withSavedArgsChange: boolean | null
  withOnStart: boolean | null
  withOnEnd: boolean | null
  /** Whether the callbacks of a run return promises. With null, some of them do */
  asyncCallbacks: boolean | null
  /** Whether these callbacks take time. With null, those of some runs do */
  lastingCallbacks: boolean | null
  /** Whether callbacks of a run or the saves of its failed variants throw. With null, those of some runs do */
  withCallbackErrors: boolean | null
  /** Whether a user stays in the debugger after each error of a test */
  withDebugger: boolean | null
  findBestError: boolean | null
  limitArgOnError: false | true | 'func' | null
  includeErrorVariant: boolean | null
  dontThrowIfError: boolean | null
  withSeed: boolean | null
  cyclesMax: number
  modeType: 'forward' | 'backward' | 'random' | null
  modeCyclesMax: number
  modeAttemptsMax: number
  modesCountMax: number
  withTimeLimits: boolean | null
  withEquals: boolean | null
  parallel: number | boolean | null
  sequentialOnError: boolean | null
  async: boolean | null
  withDelay: boolean | null
  /** With 1, all async tests of a run take the same time */
  testDurationsCountMax: number
  withTimeout: boolean | null
  /** Whether a run is aborted from outside */
  withAbort: boolean | null
  /** Whether an async test ends at once when its signal aborts. The others go on to their end */
  abortableTests: boolean | null
  withLog: boolean | null
  seed: number
}
