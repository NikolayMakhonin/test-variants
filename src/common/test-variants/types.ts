/* eslint-disable max-lines -- The whole contract of the library is here, so its reader finds an option with all its parts in one file */
import type { IAbortSignalFast } from '@flemist/abort-controller-fast'
import type { IClock, Obj, PromiseLikeOrValue } from '@flemist/simple-utils'
import type { TestVariantsTemplates } from './iterator/types'
import type { TestVariantsError } from './TestVariantsError'

/**
 * Tests one variant, which is one combination of the values of the args. Each call counts as one test. The test fails if
 * the function throws, or if the promise that it returns rejects. It should not change the object `args`, because after
 * an error, the run needs it for the log, for the save, and for the search for a better error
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

/** The options of createTestVariants. They hold for each run of the test */
export type CreateTestVariantsOptions<Args extends Obj> = {
  /**
   * Creates the store in which each run with the option saveErrorVariants keeps its variants. By default, or with null, they
   * are in files in Node.js, while a browser has no files, so this option of a run does nothing there without a store
   */
  createSaveErrorVariantsStore?: null | CreateSaveErrorVariantsStore<Args>
}

/**
 * Runs the test with the variants that the templates give, as the options say. The promise rejects with the error that ends
 * the run. The error of a failed test comes as a TestVariantsError, which names its variant. With findBestError, an error
 * of a test does not end the run, and the promise rejects at the end with the best error.
 * If a run comes to its end without an error, but has tested no variant besides the saved ones, it rejects too, because it
 * has checked nothing new. Then the templates give no variant, or the saved variants have taken all of limitTime. But a run
 * whose tests are turned off by a 0 in its options, such as `limitTests: 0`, passes.
 * The template of an arg is an array of its values, or a function that gives this array. The function gets the args that
 * stand before its own one in the templates. A read of any other arg throws, because that arg has no value yet. The
 * function can give any values for the args, also other ones at each call. But with findBestError, it should always give
 * the same values for the same args, because the run then knows a failed variant by the indexes of its values. If it gives
 * an empty array, no variant has these args. The run keeps every array that it gets, so none of them should change before
 * the run ends. For a test that takes only a seed, or no args at all, the templates are `{}`, which give one variant
 */
export type TestVariantsRun<Args extends Obj> = <
  ArgsExtra extends Obj,
  SavedArgs = Args,
>(
  templates: TestVariantsTemplatesExt<Omit<Args, 'seed'>, ArgsExtra>,
  // One parameter, but as a rest parameter, because only the type of such a one can say when a call can leave it out
  ...options: IfSeedRequired<
    Args,
    [options: TestVariantsRunOptions<Args, SavedArgs>],
    [options?: null | TestVariantsRunOptions<Args, SavedArgs>]
  >
) => Promise<TestVariantsResult<Args>>

/**
 * The template of each arg that the test function declares, and of any further args, which the test gets too. A further arg
 * can help to compute the values of the args after it, or to make more combinations.
 * An arg that the test declares as optional needs a template too, such as `filters: [null]`. Otherwise, a misspelled name,
 * such as `fliters`, would compile as a further arg, and the test would run without its `filters`
 */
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

/** The options of a run. If the test declares an arg `seed` that is not optional, the option getSeed is not optional either */
export type TestVariantsRunOptions<
  Args extends Obj = Obj,
  SavedArgs = Args,
> = TestVariantsRunOptionsBase<Args, SavedArgs> &
  IfSeedRequired<Args, { getSeed: object }, unknown>

/**
 * Gives the type Then if a test with these args declares an arg `seed` that is not optional, and otherwise the type Else.
 * Without getSeed, the seed of such a test would be undefined. Many generators of random numbers take this too, and then
 * give other numbers each time. The run would look right, but nobody could repeat a test that has failed
 */
type IfSeedRequired<Args extends Obj, Then, Else> = Args extends {
  seed: unknown
}
  ? Then
  : Else

/** All options of a run, of which none is required */
export type TestVariantsRunOptionsBase<Args extends Obj, SavedArgs = Args> = {
  /**
   * The modes in which the run goes through the variants. They take turns in the order of this list, and after the last
   * one the first one comes again. The turn of a mode ends when the mode has made its `cycles`, or when it reaches a
   * limit of its own. Its next turn goes on from there. A mode with 0 as its `limitTests`, `cycles`, or `attemptsPerVariant`
   * makes no test, and the run ends by the other modes, as if it had only them. Default: one mode `forward`
   */
  iterationModes?: null | readonly ModeConfig[]
  /**
   * How many times the run goes through all variants. With iterationModes, it is how many times each mode `forward` and
   * `backward` has to make its own `cycles`. The run checks this after each turn of the last mode in the list. Default: 1.
   * A mode `random` does not count beside these modes. If all modes are `random`, it is how many turns each of them has,
   * which only the limits of the mode end. By default, there is no limit then. The run goes on until it reaches its own
   * limitTests or limitTime, or until an error or an abort ends it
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
   * too. If they take all of it, the run rejects after them, because it has tested nothing new. By default, there is no limit
   */
  limitTime?: null | number
  /**
   * Gives a seed for each test, such as a random number. The test gets it as `seed` among its args. If the test makes
   * all its random values from the seed, a test that has failed can be repeated with the same values. The tests of a saved
   * variant get the seed of its file, and seeds of this function only if the file has none.
   * If the test declares an arg `seed`, the seeds have its type. If that arg is not optional, TypeScript asks for this
   * option
   */
  getSeed?: null | ((params: GetSeedParams) => Args['seed'])
  /**
   * How many async tests can run at the same time. true means any number of them, and false means one. If a test fails, no
   * other test starts until its variant is saved, and onEnd and onError have ended for it. Then the run aborts the signals
   * of the other running tests, and ends when they have ended. With findBestError, it lets them go on, and starts further
   * tests. Default: 1
   */
  parallel?: null | number | boolean | ParallelOptions
  /**
   * How many milliseconds a test can take, or a function that gives this number for each test. A test that takes longer
   * fails with a TimeoutError. If it is async, its signal aborts after this time. The run then waits for the end of the
   * test, so that what the test still does, such as closing a connection, does not meet the next one. An error that the test
   * throws meanwhile goes into the log and into `laterErrors` of the TestVariantsError, unless it is the reason of the abort.
   * But the run waits no longer than this time once more, and then goes on beside the test. With null, undefined, or 0, there
   * is no limit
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
   * if there is none. If one of your functions throws after an error, such as a template function, getSeed, or
   * onModeChange, the run ends too. It still rejects with the best error until then, and `laterErrors` of this error holds
   * that of the function. With true, the options of the search have their defaults
   */
  findBestError?: null | boolean | FindBestErrorOptions
  /**
   * Tells whether two objects among the values of an arg are the same. The run compares values by itself: arrays, plain
   * objects, and those of built-in classes that hold data, such as Date and Map, by their content. It asks this function
   * only about two objects that differ for it, such as those of a class of yours. The function serves all args, so it gets
   * the objects of each of them.
   * The run needs this to find each saved variant among the variants of the templates. With limitArgOnError, it also needs
   * it to see whether a template function has given the same list as for the failed variant, and with nearBestError, to find
   * the value of the failed variant in another list
   */
  equals?: null | Equals
  /**
   * Saves the variant of an error into a file, before onEnd and onError are called for it, and tests all saved variants at
   * the start of each later run. With findBestError, each better error gets a file of its own, because its cause can be
   * another one than that of the error before. A run with the mode `backward` alone can so make a file for each of its
   * failed tests.
   * An error of the save does not take the place of the error of the test: the log shows it, and `laterErrors` of the
   * TestVariantsError holds it. Such an error also comes if later runs with the same templates and options would not find the
   * variant again by its file, for example because it keeps no functions. It names the args whose values they would not find.
   * A browser has no files. There, this option does nothing unless you pass createSaveErrorVariantsStore to
   * createTestVariants.
   * The templates can change after a save. If a file lacks an arg of the templates, the arg gets the first value of its
   * template. But if the template lists undefined, the arg is undefined, because older versions of the library left such an
   * arg out of the file. If a file has a value that is not in the templates, the run skips it. If a file has an arg without
   * a template, no run can ever test its variant, so the run rejects before its first test, with an error that names all
   * such files and args
   */
  saveErrorVariants?: null | false | SaveErrorVariantsOptions<Args, SavedArgs>
  /**
   * After an error, the run comes to a `debugger` statement, at which an attached debugger stops. If you stay there for more
   * than 50 ms, the run repeats the variant without its timeout, up to 5 times, so that you can step through its test at any
   * pace. With true, the run leaves this statement out
   */
  dontPauseDebuggerOnError?: null | boolean
  /**
   * Called before each test. If it throws, the test does not run, and its variant counts as failed with this error.
   * Neither onEnd nor onError is called for it then. If the run is aborted while onStart lasts, the test does not run
   * either, but onEnd is called, with the reason of the abort as the error
   */
  onStart?: null | OnTestStartCallback<Args>
  /**
   * Called after each test, also after a failed one. If it throws after a test that has passed, the variant counts as
   * failed with this error, and onError is not called for it. If it throws after a failed test, its error does not take the
   * place of the error of the test, but goes into the log and into `laterErrors` of the TestVariantsError
   */
  onEnd?: null | OnTestEndCallback<Args>
  /**
   * Called after onEnd if the test has failed, but not if it has failed after an abort of the run, by abortSignal or by
   * an error of a parallel test. If it throws, its error goes the same way as one of onEnd after a failed test
   */
  onError?: null | OnErrorCallback<Args>
  /**
   * Called when the turn of a mode begins, also at the start of the run, but after the tests of the saved variants. If
   * it throws, the run ends, also with findBestError
   */
  onModeChange?: null | OnModeChangeCallback
  /** With false, the run writes no log. An object says how it writes it. Default: true, which is the same as `{}` */
  log?: null | boolean | TestVariantsLogOptions
  /**
   * Each time after this many milliseconds, the run waits before its next test until timers and other events have had
   * their turn. Sync tests block them, and so do async tests that wait only for promises. Without these waits, a long
   * run of such tests can exceed the browserDisconnectTimeout of Karma. With 0, the run waits after each test, and with
   * Infinity never. Default: 1000
   */
  yieldInterval?: null | number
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
   * With true, the mode looks for a better error near the best one first. If the args alone decide whether your test fails,
   * this mostly takes far fewer tests than a search by random variants alone. If it also depends on the seed, this can take
   * as many, because each test gets a new seed. After each new best error of findBestError, the mode takes the failed
   * variant with one arg moved closer to the first value of its template. If a template function then gives a later arg a
   * list without its value, this arg gets the value at the same index of that list, or its last one. The longer this brings
   * no better error, the more random variants come between such variants. Until the first error, and without findBestError,
   * this option changes nothing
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
   * The index of the seed, from 0 on. The tests of saved variants do not count, so that the seeds do not depend on them.
   * Each of these tests that needs a seed gets the index 0
   */
  seedIndex: number
}

export type ParallelOptions = {
  /** Means the same as the option `parallel` with a number or a boolean. Default: 1 */
  count?: null | number | boolean
  /** With findBestError, only one test runs at a time after the first error */
  sequentialOnError?: null | boolean
}

export type FindBestErrorOptions = {
  /**
   * With true, an error also limits each arg by itself. The run then leaves out the variants in which an arg has a
   * value that comes later in its template than its value in the best failed variant. For example, after an error of
   * a=2 b=1, it leaves out a=1 b=2, although this variant comes before the failed one. If a template function gives
   * the values of the arg, this holds only for a list with the same values in the same order as the list of the
   * failed variant. Every other list keeps all its values, because the order of one list tells nothing about another.
   * With a function in place of true, this function decides for each arg whether it has this limit
   */
  limitArgOnError?: null | boolean | LimitArgOnError
  /**
   * With true, the run does not reject with the best error, but gives it as `bestError` of its result, also if it is that
   * of a saved variant. The run still rejects if one of your functions has ended the search by an error
   */
  dontThrowIfError?: null | boolean
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- An arg can have values of any type, and the function reads their properties without a cast
export type Equals = (a: any, b: any) => boolean

/**
 * Decides whether the run leaves out the values of an arg that come after the one at maxValueIndex. The run asks it anew
 * for each variant, so it should be fast, and always give the same answer for the same params. The run does not ask it
 * if there are no such values, if the order of the variants leaves them out anyway, as it always does for the first arg,
 * or if a template function has given another list than for the failed variant
 */
export type LimitArgOnError = (params: LimitArgOnErrorParams) => boolean

export type LimitArgOnErrorParams = {
  /** The name of the arg */
  name: string
  /** All values of the arg. If a template function gives them, it has given the same ones for the failed variant */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- An arg can have values of any type, and the function compares them without a cast
  values: readonly any[]
  /** The index that the value of the arg in the best failed variant has among `values` */
  maxValueIndex: number
}

export type SaveErrorVariantsOptions<Args extends Obj, SavedArgs = Args> = {
  /**
   * The folder of the saved variants. At its start, a run tests the variants of all `*.json` files in this folder, but not
   * in the folders inside it. It takes them in the order of the mode `forward`, one at a time also with `parallel`, so the
   * first error is the best one among them. The run ends with this error.
   * A file holds the args of one variant as JSON. A value that JSON cannot hold stands there as an object with one key, a
   * dollar sign with the name of its type, such as `{ "$undefined": true }`, `{ "$number": "Infinity" }`,
   * `{ "$Date": "2026-12-31T00:00:00.000Z" }`, or `{ "$Map": [["a", 1]] }`. The function `converterTypedJson` of
   * `@flemist/simple-utils` makes and reads these objects, and its comment lists all types. The file keeps no functions,
   * and an object of a class of yours only as a plain object
   */
  dir: string
  /**
   * How many times to test each saved variant. Each of these tests gets the same args and the same seed, those of the
   * file. So this is for errors that do not come every time, because they also depend on something else, such as the time
   * or Math.random. Default: 1
   */
  attemptsPerVariant?: null | number
  /**
   * Gives the path of the next file into which the run saves a variant, absolute or relative to `dir`. It has to be a `.json`
   * file in `dir`, but not in a folder inside it, because later runs read no other files. The run asks for the first path
   * at its start, and rejects before its first test if this path is wrong. With findBestError, it asks for one more path at
   * each further better error. If the file exists already, the new variant replaces the one in it. So if the name depends on
   * `dateStart` alone, each run leaves one file, that of its best error. With a fixed name, all runs share one file.
   * By default, or with null, the name of each file holds the UTC time when the run has begun and a random text, such as
   * `2025-12-30_12-34-37_vw3h626wg7m.json`
   */
  getFilePath?: null | ((params: GetFilePathParams) => string | null)
  /**
   * Gives what to save for the args, for example the ids of objects of your classes. A string goes into the file as it is, so
   * it has to be JSON. Any other value is turned into JSON as the comment of `dir` tells
   */
  argsToJson?: null | ((args: ArgsWithSeed<Args>) => string | SavedArgs)
  /**
   * Gets what a file holds and returns the args. The run skips a saved variant whose values are not in the templates. From a
   * file, an object of a class of yours comes as a plain object, which the templates do not have. So return their object in
   * place of it, or let `equals` find it. An arg that is undefined in the result counts as one that the file lacks
   */
  jsonToArgs?: null | ((json: SavedArgs) => ArgsWithSeed<Args>)
  /**
   * With true and findBestError, the first error of a saved variant does not end the run. The run goes on with the
   * variants before the failed one. It leaves out the other saved variants, because all of them come after it
   */
  useToFindBestError?: null | boolean
  /**
   * With true, the run does not skip a saved variant with a value that its template does not give, for example because you
   * have removed this value since the save. Only the saved variants themselves are tested with such values. The modes test
   * the values of the templates alone. If a variant of this kind fails, and useToFindBestError lets the run go on, the value
   * counts as one that comes after all values of its template
   */
  extendTemplates?: null | boolean
}

export type GetFilePathParams = {
  /** When the run has begun */
  dateStart: Date
}

/** Creates the store for a run that has the option saveErrorVariants */
export type CreateSaveErrorVariantsStore<Args extends Obj> = <SavedArgs>(
  /**
   * This option of the run. The store decides what `dir`, `getFilePath`, `argsToJson`, and `jsonToArgs` mean for it, while
   * the run follows the other options itself
   */
  options: SaveErrorVariantsOptions<Args, SavedArgs>,
  /** When the run has begun */
  dateStart: Date,
) => SaveErrorVariantsStore<Args>

/** Keeps the variants of errors from one run to the next ones */
export type SaveErrorVariantsStore<Args extends Obj> = {
  /**
   * Saves one more variant, and gives it as `load` will give it to later runs. From this, the run sees whether they can find
   * the variant again, and tells if they cannot. The run calls it for the error that ends it, or with findBestError for each
   * better error. A call can come before the last one has ended. If it throws, the run tells this error beside that of the
   * test
   */
  save: (args: ArgsWithSeed<Args>) => PromiseLikeOrValue<SavedVariant<Args>>
  /**
   * Gives the variants that all runs have saved, those of the newest run first. The run calls it once, before its first test
   */
  load: () => PromiseLikeOrValue<readonly SavedVariant<Args>[]>
}

export type SavedVariant<Args extends Obj> = {
  args: ArgsWithSeed<Args>
  /** Where the store has the variant, such as the path of its file. The log and the errors of the run show it */
  location: string
}

/** If it returns a promise, the test waits for it */
export type OnTestStartCallback<Args extends Obj> = (
  event: TestStartEvent<Args>,
) => PromiseLikeOrValue<void>

export type TestStartEvent<Args extends Obj> = {
  args: ArgsWithSeed<Args>
  /** The index of the test in the run, from 0 on. The tests of saved variants count too */
  testIndex: number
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

export type TestErrorEvent<Args extends Obj> = TestStartEvent<Args> & {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- A test can throw any value, and code reads its message without a cast
  error: any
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

export type TestVariantsLogOptions = {
  /** How many milliseconds pass between two messages of the type `progress`. With Infinity, none comes. Default: 5000 */
  progressInterval?: null | number
  /** With true, the messages of the type `debug` come too */
  debug?: null | boolean
  /** Gets each message, and can leave messages out by their type. By default, console.log gets the text of each */
  func?: null | TestVariantsLogFunc
  /**
   * Gives the text of the args, the events, and the errors in the messages, and the text of the args in the message of a
   * TestVariantsError. Default: formatAny of simple-utils
   */
  format?: null | TestVariantsLogFormat
}

/** What a message of the log is about */
export type TestVariantsLogType =
  /**
   * The start and the end of the tests of saved variants, each file whose variant is skipped, and each file that lacks args,
   * with the values that these args get
   */
  | 'replay'
  /** The start of the run */
  | 'start'
  /**
   * How many tests have started, and how long the run has taken, each time after `progressInterval`, also while an async
   * test runs. Sync tests block this message until the run waits as `yieldInterval` says, so it can come later.
   * If an async test has lasted for the whole time since the last of these messages, another message shows its args, so
   * that you see which test hangs. Each test is shown once. If there are several, one of them comes after each of these
   * messages, in the order in which they have started
   */
  | 'progress'
  /** The end of the run, unless an error or an abort has ended it */
  | 'completed'
  /**
   * An error of a template, getSeed, timeout, a test, the save of its variant, or the search of findBestError, with the
   * args, but not if the test has failed after an abort of the run. The path of the file into which the run has saved the
   * variant of a failed test, and that of the file with a saved variant that has failed. An error of a callback, with its
   * event. An error of a subscriber of the signal of a test, with the reason of the abort, unless the run rejects with this
   * error
   */
  | 'error'
  /**
   * The mode and its options. The first mode is written at once. Later, a mode is written only together with a message
   * of the type `progress`, and only if the last written mode is another one
   */
  | 'modeChange'
  /** What serves only to debug this library. It comes only with the option `debug` */
  | 'debug'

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
  bestError: null | TestVariantsError<Args>
}
