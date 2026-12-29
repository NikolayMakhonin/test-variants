/* eslint-disable max-lines -- The whole contract of the library is here, so its reader finds an option with all its parts in one file */
import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import type { IClock, Obj, PromiseLikeOrValue } from '@flemist/simple-utils'
import type { TestVariantsTemplates } from './iterator/types'

/**
 * Tests one variant, which is one combination of the values of the args. Each call counts as one test. The test fails if
 * the function throws, or if the promise that it returns rejects. It should not change the object `args`, because after
 * an error, the run logs and saves this object
 */
export type TestVariantsTest<Args extends Obj> = (
  args: ArgsWithSeed<Args>,
  options: TestVariantsTestOptions,
) => PromiseLikeOrValue<TestVariantsTestResult>

/** The args of a test, with the seed that getSeed gives. Without getSeed, they have no seed */
export type ArgsWithSeed<Args extends Obj> = Args & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- getSeed can give any value, and tests use it without a cast
  seed?: any
}

export type TestVariantsTestOptions = {
  /**
   * Aborts when the test should stop: if it takes longer than its timeout, if the abortSignal of the run aborts, or if
   * an error of a parallel test ends the run. It also aborts at the end of the run, so that everything that a test has
   * left running can stop. Until then, a subscription that the test does not end stays in memory
   */
  abortSignal: IAbortSignalFast
  /** The option `clock` of the run. A test that takes dates, times, and timers from it can run with a mocked time */
  clock: IClock
}

/**
 * How many iterations the test has made, for a test that checks many cases in a loop of its own. The result of the run
 * holds their sum. A number counts as iterationsSync. Without a value, the test counts as one iteration, which is async
 * if the test has returned a promise
 */
// eslint-disable-next-line @typescript-eslint/no-invalid-void-type -- Without void, a test that returns nothing would not fit
export type TestVariantsTestResult = number | void | TestIterations

export type TestIterations = {
  iterationsAsync: number
  iterationsSync: number
}

/**
 * Takes the templates. The template of an arg is an array of its values, or a function that gives this array. The
 * function gets the args that stand before its own one in the templates. If it gives an empty array, no variant has
 * these args. For a test that takes only a seed, or no args at all, the templates are `{}`, which give one variant
 */
export type TestVariantsSetArgs<Args extends Obj> = <ArgsExtra extends Obj>(
  args: TestVariantsTemplatesExt<Omit<Args, 'seed'>, ArgsExtra>,
) => TestVariantsCall<Args>

/** The template of each arg that the test function declares, and of any further args, which the test gets too */
export type TestVariantsTemplatesExt<
  Args extends Obj,
  ArgsExtra extends Obj,
> = TestVariantsTemplates<{
  [Name in keyof Args | keyof ArgsExtra]: Name extends keyof Args
    ? Args[Name]
    : Name extends keyof ArgsExtra
      ? ArgsExtra[Name]
      : never
}> & {
  /** The seed has no template. Set the option getSeed instead */
  seed?: never
}

/**
 * Runs the tests. The promise rejects with the error that ends the run. With findBestError, an error of a test does not
 * end the run, and the promise rejects at the end with the best error
 */
export type TestVariantsCall<Args extends Obj> = <SavedArgs = Args>(
  options?: null | TestVariantsRunOptions<Args, SavedArgs>,
) => Promise<TestVariantsResult<Args>>

export type TestVariantsRunOptions<Args extends Obj = Obj, SavedArgs = Args> = {
  /**
   * The modes in which the run goes through the variants. They take turns in the order of this list, and after the last
   * one the first one comes again. The turn of a mode ends when the mode has made its `cycles`, or when it reaches a
   * limit of its own. Its next turn goes on from there. Default: one mode `forward`
   */
  iterationModes?: null | readonly ModeConfig[]
  /**
   * How many times the run goes through all variants. With iterationModes, it is how many times each mode `forward` and
   * `backward` has to make its own `cycles`. The run checks this after each turn of the last mode in the list. Modes
   * `random` do not count. With such modes alone, the run goes on until it reaches its own limitTests or limitTime, or
   * until an error or an abort ends it. Default: 1
   */
  cycles?: null | number
  /**
   * How many tests the run can make. Each repeat of a variant counts, but the tests of saved variants do not. By
   * default, there is no limit
   */
  limitTests?: null | number
  /**
   * How many milliseconds the run can take. After this time it starts no other test, but it does not interrupt a
   * running one. Use `timeout` for that. The limit never ends the tests of the saved variants, but their time counts
   * too. By default, there is no limit
   */
  limitTime?: null | number
  /**
   * Gives a seed for each test, such as a random number. The test gets it as `seed` among its args. If the test makes
   * all its random values from the seed, a test that has failed can be repeated with the same values
   */
  getSeed?: null | ((params: GetSeedParams) => unknown)
  /**
   * How many async tests can run at the same time. true means any number of them, and false means one. If a test fails, no
   * other test starts until onEnd and onError have ended for it. Then the run aborts the signals of the other running
   * tests, and ends when they have ended. With findBestError, it lets them go on, and starts further tests. Default: 1
   */
  parallel?: null | number | boolean | ParallelOptions
  /**
   * How many milliseconds a test can take, or a function that gives this number for each test. A test that takes longer
   * fails with a TimeoutError. If it is async, its signal aborts after this time, and the run does not wait for its end.
   * With null, undefined, or 0, there is no limit
   */
  timeout?:
    null | number | ((args: ArgsWithSeed<Args>) => number | null | undefined)
  /**
   * Aborts the run. The run then starts no other test, and aborts the signals of the running ones. When they have
   * ended, it rejects with the reason of the abort, unless the error of a test has ended the run before. An error that a
   * callback throws after the abort is only logged
   */
  abortSignal?: null | IAbortSignalFast
  /** The clock that every test gets. Pass a ClockMock to run the tests with a mocked time. Default: clockReal */
  clock?: null | IClock
  /**
   * Searches for the best error instead of ending at the first one. The best error is that of the failing variant that
   * comes first in the order of the mode `forward`. If the templates list their simplest values first, this variant is
   * the easiest one to debug. After each error, the run goes on only with the variants before the failed one, and ends
   * if there is none. With true, the options of the search have their defaults
   */
  findBestError?: null | boolean | FindBestErrorOptions
  /**
   * Saves the variant of an error into a file, and tests all saved variants at the start of each later run. Works only
   * in Node.js. In a browser, this option does nothing
   */
  saveErrorVariants?: null | false | SaveErrorVariantsOptions<Args, SavedArgs>
  /**
   * Runs a `debugger` statement after an error, at which an attached debugger stops. If you stay there for more than 50
   * ms, the run repeats the variant, up to 5 times, so that you can step through its test. Default: true
   */
  pauseDebuggerOnError?: null | boolean
  /**
   * Called before each test. If it throws, the test does not run, and its variant counts as failed with this error.
   * Neither onEnd nor onError is called for it then. If the run is aborted while onStart lasts, the test does not run
   * either, but onEnd is called, with the reason of the abort as the error
   */
  onStart?: null | OnTestStartCallback<Args>
  /**
   * Called after each test, also after a failed one. If it throws, the variant counts as failed with this error, and
   * onError is not called for it
   */
  onEnd?: null | OnTestEndCallback<Args>
  /**
   * Called after onEnd if the test has failed, but not if it has failed after an abort of the run, by abortSignal or by
   * an error of a parallel test. If it throws, its error takes the place of the error of the test
   */
  onError?: null | OnErrorCallback<Args>
  /**
   * Called when the turn of a mode begins, also at the start of the run, but after the tests of the saved variants. If
   * it throws, the run ends with this error, also with findBestError
   */
  onModeChange?: null | OnModeChangeCallback
  /** What to write into the log. true means the defaults of TestVariantsLogOptions, false nothing. Default: true */
  log?: null | boolean | TestVariantsLogOptions
  /**
   * Each time after this many milliseconds, the run waits before its next test until timers and other events have had
   * their turn. Sync tests block them, and so do async tests that wait only for promises. Without these waits, a long
   * run of such tests can exceed the browserDisconnectTimeout of Karma. true means 1000, and false and 0 turn the waits
   * off. Default: 1000
   */
  yieldInterval?: null | boolean | number
  /**
   * The clock by which the run itself measures limitTime, timeout, and all its other times. It is separate from
   * `clock`, so that a mocked time of the tests does not stop these times. Pass a mock only to test this library.
   * Default: clockReal
   */
  clockInternal?: null | IClock
}

/** A way in which the run goes through the variants */
export type ModeConfig =
  ForwardModeConfig | BackwardModeConfig | RandomModeConfig

/**
 * Goes through all variants from the first one to the last one. The last arg of the templates changes first, like the
 * last digit when counting: `{ a: [1, 2], b: [1, 2] }` gives a=1 b=1, a=1 b=2, a=2 b=1, a=2 b=2
 */
export type ForwardModeConfig = SequentialModeConfig & {
  mode: 'forward'
}

/** Goes through all variants from the last one to the first one, in the reverse order of the mode `forward` */
export type BackwardModeConfig = SequentialModeConfig & {
  mode: 'backward'
}

/** Takes a random variant for each test. It can take the same one again, so this mode has no `cycles` */
export type RandomModeConfig = BaseModeConfig & {
  mode: 'random'
  /**
   * With true, the mode looks for a better error near the best one first. This mostly takes far fewer tests than a search by
   * random variants alone. After each new best error of findBestError, it takes the failed variant with one arg moved closer
   * to the first value of its template. The longer this brings no better error, the more random variants come between such
   * variants. Until the first error, and without findBestError, this option changes nothing
   */
  nearBestError?: null | boolean
}

/** The options that only the modes `forward` and `backward` have */
export type SequentialModeConfig = BaseModeConfig & {
  /** How many times the mode goes through all variants until its turn ends. Default: 1 */
  cycles?: null | number
  /**
   * How many times in a row each variant is tested. With getSeed, each of these tests has a seed of its own. Default: 1
   */
  attemptsPerVariant?: null | number
}

/** The limits of a turn, which each mode can have. When a turn reaches one of them, the next mode has its turn */
export type BaseModeConfig = {
  /**
   * How many milliseconds a turn can take, from its first test on. A running test is not interrupted. By default, there
   * is no limit
   */
  limitTime?: null | number
  /** How many tests a turn can make. Each repeat by attemptsPerVariant counts. By default, there is no limit */
  limitTests?: null | number
}

export type ModeType = ModeConfig['mode']

export type GetSeedParams = {
  /**
   * How many tests have started before this one. The tests of saved variants do not count, so the seeds do not depend
   * on them
   */
  tests: number
}

export type ParallelOptions = {
  /** Means the same as the option `parallel` with a number or a boolean. Default: 1 */
  count?: null | number | boolean
  /** With findBestError, only one test runs at a time after the first error */
  sequentialOnError?: null | boolean
}

export type FindBestErrorOptions = {
  /**
   * Tells whether two values of an arg are the same. By it, the run finds the variant of an error, and each saved
   * variant, among the variants of the templates. Set it if a template function makes new objects at each call, or if a
   * saved variant has objects. An error whose variant is not found does not narrow the search. Default: Object.is
   */
  equals?: null | Equals
  /**
   * With true, an error also limits each arg by itself. The run then leaves out the variants in which an arg has a
   * value that comes later in its template than its value in the failed variant. For example, after an error of a=2
   * b=1, it leaves out a=1 b=2, although this variant comes before the failed one. A function decides this for each arg
   */
  limitArgOnError?: null | boolean | LimitArgOnError
  /** With true, the run can test the best failed variant again. This serves only to test this library */
  includeErrorVariant?: null | boolean
  /** With true, the run does not reject with the best error, but gives it as `bestError` of its result */
  dontThrowIfError?: null | boolean
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- An arg can have values of any type, and the function reads their properties without a cast
export type Equals = (a: any, b: any) => boolean

/**
 * Decides whether the run leaves out the values of an arg that come after the one at maxValueIndex. The run asks it anew
 * for each variant, so it should be fast, and always give the same answer for the same options. The run does not ask when
 * the order of the variants leaves these values out anyway, as it always does for the first arg
 */
export type LimitArgOnError = (options: LimitArgOnErrorOptions) => boolean

export type LimitArgOnErrorOptions = {
  /** The name of the arg */
  name: string
  /**
   * All values of the arg. If a template function gives them, they depend on the args before it, and can be fewer than in
   * the failed variant
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- An arg can have values of any type, and the function compares them without a cast
  values: readonly any[]
  /** The index of the value that the arg has in the best failed variant */
  maxValueIndex: number
}

export type SaveErrorVariantsOptions<Args extends Obj, SavedArgs = Args> = {
  /**
   * The folder of the saved variants. A run saves into one file, in which a better error of findBestError replaces the
   * one before. At its start, a run tests the variants of all `*.json` files in this folder, but not in the folders
   * inside it. It takes them in the order of the mode `forward`, one at a time also with `parallel`, so the first error is
   * the best one among them. The run ends with this error
   */
  dir: string
  /** How many times to test each saved variant, for errors that do not come every time. Default: 1 */
  attemptsPerVariant?: null | number
  /**
   * Gives the path of the file into which the run saves, absolute or relative to `dir`. By default, or with null, the
   * file is in `dir`, with the date and a random text as its name, such as `2025-12-30_12-34-37_vw3h626wg7m.json`
   */
  getFilePath?:
    null | ((options: GenerateErrorVariantFilePathOptions) => string | null)
  /**
   * Gives what to save for the args, for example if they hold instances of classes. A string goes into the file as it
   * is, so it has to be JSON. Any other value is turned into JSON
   */
  argsToJson?: null | ((args: ArgsWithSeed<Args>) => string | SavedArgs)
  /**
   * Gets the parsed content of a file and returns the args. The run skips a saved variant whose values are not in the
   * templates. Objects from a file are never there, because JSON makes new ones. So return the objects of the templates
   * in place of them, or let `equals` of findBestError find them
   */
  jsonToArgs?: null | ((json: SavedArgs) => ArgsWithSeed<Args>)
  /**
   * With true and findBestError, the first error of a saved variant does not end the run. The run goes on with the
   * variants before the failed one. It leaves out the other saved variants, because all of them come after it
   */
  useToFindBestError?: null | boolean
  /**
   * With true, the run adds the values of the saved variants to the templates that do not have them, so it does not
   * skip these variants. It still skips a saved variant with an arg that has no template
   */
  extendTemplates?: null | boolean
}

export type GenerateErrorVariantFilePathOptions = {
  /** When the run has begun */
  sessionDate: Date
}

/** If it returns a promise, the test waits for it */
export type OnTestStartCallback<Args extends Obj> = (
  event: TestStartEvent<Args>,
) => PromiseLikeOrValue<void>

export type TestStartEvent<Args extends Obj> = {
  args: ArgsWithSeed<Args>
  /**
   * How many tests have started before this one, so it is the index of the test. The tests of saved variants count here
   */
  tests: number
}

/** If it returns a promise, the run waits for it */
export type OnTestEndCallback<Args extends Obj> = (
  event: TestEndEvent<Args>,
) => PromiseLikeOrValue<void>

export type TestEndEvent<Args extends Obj> = TestStartEvent<Args> & {
  /** The iterations of the test. If the test has failed, it is undefined */
  result?: TestIterations
  /** The error of the test. If the test has passed, it is undefined */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- A test can throw any value, and code reads its message without a cast
  error?: any
}

/** If it returns a promise, the run waits for it */
export type OnErrorCallback<Args extends Obj> = (
  event: TestErrorEvent<Args>,
) => PromiseLikeOrValue<void>

export type TestErrorEvent<Args extends Obj> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- A test can throw any value, and code reads its message without a cast
  error: any
  args: ArgsWithSeed<Args>
  /** The index of the test, as in the events of onStart and onEnd */
  tests: number
}

/** If it returns a promise, the run waits for it */
export type OnModeChangeCallback = (
  event: ModeChangeEvent,
) => PromiseLikeOrValue<void>

export type ModeChangeEvent = {
  /** The mode whose turn begins */
  mode: ModeConfig
  /** The index of the mode in iterationModes */
  modeIndex: number
  /** How many tests have started before this turn. The tests of saved variants count here */
  tests: number
}

/** Which messages the run writes into the log, and how */
export type TestVariantsLogOptions = {
  /**
   * The start and the end of the tests of saved variants, and each file whose variant is skipped. With false, `progress`
   * writes nothing during these tests either. Default: true
   */
  replay?: null | boolean
  /** The start of the run. Default: true */
  start?: null | boolean
  /**
   * How many tests have started, and how long the run has taken, each time after this many milliseconds, also while an
   * async test runs. Sync tests block this message until the run waits as `yieldInterval` says, so it can come later.
   * true means 5000, and false and 0 turn these messages off. Default: 5000
   */
  progress?: null | boolean | number
  /** The end of the run, unless an error or an abort has ended it. Default: true */
  completed?: null | boolean
  /**
   * An error of a template, getSeed, timeout, or a test, with the args, but not if the test has failed after an abort of
   * the run. An error of a callback, with its event. An error of a subscriber of the signal of a test, with the reason of
   * the abort, unless the run rejects with this error. Default: true
   */
  error?: null | boolean
  /**
   * The mode and its options. The first mode is written at once. Later, a mode is written only together with a message
   * of `progress`, and only if the last written mode is another one. Default: true
   */
  modeChange?: null | boolean
  /** Messages that serve only to debug this library. Default: false */
  debug?: null | boolean
  /** Gets each message. Default: console.log */
  func?: null | TestVariantsLogFunc
  /** Gives the text of the args, the events, and the errors in the messages. Default: formatAny of simple-utils */
  format?: null | TestVariantsLogFormat
}

/** The option that turns the message on */
export type TestVariantsLogType = Exclude<
  keyof TestVariantsLogOptions,
  'func' | 'format'
>

export type TestVariantsLogFunc = (
  type: TestVariantsLogType,
  message: string,
) => void

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- It can be any value, and functions read its properties without a cast
export type TestVariantsLogFormat = (obj: any) => string

export type TestVariantsResult<Args extends Obj> = {
  /** The sum of the async and sync iterations of all tests that have passed, but not of the tests of saved variants */
  iterations: number
  /**
   * The best error, if dontThrowIfError of findBestError is true and a test has failed, and otherwise null. Without
   * dontThrowIfError, the run rejects with the error
   */
  bestError: null | TestVariantsBestError<Args>
}

export type TestVariantsBestError<Args extends Obj> = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- A test can throw any value, and code reads its message without a cast
  error: any
  args: ArgsWithSeed<Args>
  /** How many tests had started before the failed one. The tests of saved variants count here */
  tests: number
}
