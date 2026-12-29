import type { SavedVariant } from '../run/types'
import type {
  FindBestErrorOptions,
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
/** Gets the args before its own. The other args are missing or undefined */
export type TemplateFunc = (args: Partial<TestArgs>) => TemplateArray
export type Template = Record<string, TemplateArray | TemplateFunc>
export type SavedVariantIndexed = SavedVariant<TestArgs> & {
  /** The index of the variant among those of the run. It is -1 if the templates do not give it, and then the run skips it */
  variantIndex: number
}
/** What happens to a test, in this order. A run can lack onStart and onEnd, and onError comes only after an error */
export type TestStep = 'onStart' | 'test' | 'onEnd' | 'onError'
export type StressTestArgs = {
  argType: 'static' | 'dynamic' | null
  argValueType: 'primitive' | 'object' | null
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
  withOnStart: boolean | null
  withOnEnd: boolean | null
  /** Whether the callbacks of a run return promises. With null, some of them do */
  asyncCallbacks: boolean | null
  /** Whether these callbacks take time. With null, those of some runs do */
  lastingCallbacks: boolean | null
  /** Whether callbacks of a run throw. With null, those of some runs do */
  withCallbackErrors: boolean | null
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
  /** Whether an async test ends at once when its signal aborts. With a timeout, every test does */
  abortableTests: boolean | null
  withLog: boolean | null
  seed: number
}
