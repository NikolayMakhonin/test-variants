[![NPM Version][npm-image]][npm-url]
[![NPM Downloads][downloads-image]][downloads-url]
<!-- [![Build Status][github-image]][github-url] -->
<!-- [![Test Coverage][coveralls-image]][coveralls-url] -->

# @flemist/test-variants

Runs your test with every combination of the values that you list for its args, as nested loops over these values would. It can also test random data, look for the simplest combination that fails, and test failed combinations again in the next run. It works in Node.js and in browsers, with any test framework.

[Migration guide](MIGRATION.md) for updates to a new major version

## Install

```sh
npm install --save-dev @flemist/test-variants
```

## Usage

`createTestVariants` takes your test. The function that it returns takes the values of each arg and the [options](#options) of the run, runs the tests, and returns a promise:

```ts
import { createTestVariants } from '@flemist/test-variants'
import { expect, it } from 'vitest'
import { removeAt } from './removeAt'

const testRemoveAt = createTestVariants(
  ({ length, index }: { length: number; index: number }) => {
    const items = Array.from({ length }, (_, i) => i)
    expect(removeAt(items, index)).toEqual(items.filter(o => o !== index))
  },
)

it('removeAt', async () => {
  await testRemoveAt({
    length: [0, 1, 2, 3, 10],
    // The values can depend on the args before them. Here they are all indexes of the array
    index: ({ length }) => Array.from({ length }, (_, i) => i),
  })
})
```

This makes 16 tests, one for each index of each array. Such a combination of values, for example `length` 3 with `index` 0, is called a variant. For `length` 0, the list of `index` is empty, so there is no variant with this length. If your lists give no variant at all, the run rejects, because otherwise the test would pass without checking anything.

The test can be sync or async. The first error ends the run, and the promise rejects with a `TestVariantsError`. Its message is that of your error, followed by the variant that has failed and by the index of its test, counted from 0, so the report of your test framework tells them too. Your error is the `cause` of this error, and its `args` and `testIndex` hold the variant and this index. The log shows them as well. For example, it shows this if `removeAt` calls `splice(index)` instead of `splice(index, 1)`:

```
[test-variants] error variant: {
  length: 2,
  index: 0
}
test index: 1
AssertionError: expected [] to deeply equal [ 1 ]
    at ...
```

The test gets the values themselves that you list, not copies of them. If it has to change an array or an object, it should copy it first, because other tests get the same one.

## Random data

If you cannot list all data, let your test make random data from a seed. With the option `getSeed`, each test gets a seed of its own:

```ts
import { getRandomSeed, Random, randomInt } from '@flemist/simple-utils'
import { sortNumbers } from './sortNumbers'

const testSort = createTestVariants(
  ({ length, max, seed }: { length: number; max: number; seed: number }) => {
    const rnd = new Random(seed)
    const items = Array.from({ length }, () => randomInt(rnd, 0, max))
    expect(sortNumbers(items)).toEqual([...items].sort((a, b) => a - b))
  },
)

it('sortNumbers', async () => {
  await testSort(
    {
      length: [0, 1, 2, 3, 10, 100],
      max: [1, 10, 1000],
    },
    {
      getSeed: () => getRandomSeed(),
      // Goes through all variants 100 times, each time with other seeds
      cycles: 100,
    },
  )
})
```

The log shows the seed of a failed test among its args. To repeat this test with the same data, list only the values of its variant, and let `getSeed` return this seed. Any random generator that takes a seed will do. This one comes from `@flemist/simple-utils`.

## The simplest error

The first error often comes with more data than you want to debug. For example, if `sortNumbers` calls `sort()` without a function, which compares the numbers as texts, three of four runs of the test above stop at an array of 10 or 100 numbers.

With `findBestError`, the run goes on after an error, but only with the variants that come before the failed one. A variant comes before another one if nested loops reach it earlier, with the first arg as the outer loop. At its end, the run rejects with the error of the failed variant that comes before all other failed ones. So list the simplest values of each arg first:

```ts
it('sortNumbers', { timeout: 20_000 }, async () => {
  await testSort(
    {
      length: [0, 1, 2, 3, 10, 100],
      max: [1, 10, 1000],
    },
    {
      getSeed: () => getRandomSeed(),
      findBestError: true,
      // Takes random variants, and after an error first those near the failed one
      iterationModes: [{ mode: 'random', nearBestError: true }],
      // This mode goes on until a limit, here 10 seconds, so the timeout of the test has to be longer
      limitTime: 10_000,
    },
  )
})
```

Now the error of the run shows what is wrong, and so does the last error in the log:

```
[test-variants] error variant: {
  length: 2,
  max: 1000,
  seed: 239223016
}
test index: 131
AssertionError: expected [ 124, 86 ] to deeply equal [ 86, 124 ]
    at ...
```

Besides `random`, there are the modes `forward`, the default, which goes from the first variant to the last one, and `backward`, which goes from the last one to the first one. If you list several modes, they take turns. A mode `random` then needs a limit of its own, for example `limitTests: 1000`, because its turn does not end by itself.

## Saved errors

The next run gets other seeds, so it may not find the same error again. To keep it, add this option:

```ts
saveErrorVariants: { dir: 'tmp/errors/sortNumbers' },
```

The run then saves the args of its error as a JSON file in this folder, and the log shows the path of the file. With `findBestError`, each simpler error that the run finds gets a file of its own, because it can have another cause than the one before. Each later run first tests the variants of all files there, so after a fix, you see at once whether it works. Give each test function a folder of its own, because a run does not know for which function a file was saved. The files stay until you delete them.

A browser has no files, so this option does nothing there by itself. To save errors in a browser too, pass a store of your own to `createTestVariants`, in its second argument: `createTestVariants(test, { createSaveErrorVariantsStore })`. This is a function that returns `save` and `load`, and its comments in [types.ts](src/common/test-variants/types.ts) say what the two have to do.

Your test can change after a save:

- If you add an arg, the variants of the older files get its first value.
- If you remove an arg, the run rejects before its first test. Its error names the files that still have this arg. Remove the arg from them, or delete them.
- If you no longer list a saved value, the run skips its variant and says so in the log.

The run finds saved arrays and plain objects among yours by their content, and also values that JSON alone would lose, such as `undefined`, `Infinity`, a `Date`, or a `Map`. But a file keeps no functions, and an object of a class of yours only as a plain one. If later runs would not find the failed variant again because of this, the error of the run says so and names the args. For objects of your classes, then set the option `equals`, a function that tells whether two of them are the same. For other values, set `argsToJson` and `jsonToArgs` of `saveErrorVariants`, which change the args for the file and back.

## Async tests

If your test is async, `parallel` lets several tests run at the same time, and a test that takes longer than `timeout` fails with a `TimeoutError`, which the error of the run then has as its `cause`. The second argument of the test has a signal of `@flemist/abort-controller-fast`, which aborts when the test should stop:

```ts
import { loadUser } from './loadUser'

const testLoadUser = createTestVariants(
  async ({ id }: { id: number }, { abortSignal }) => {
    const user = await loadUser(id, abortSignal)
    expect(user.id).toBe(id)
  },
)

it('loadUser', async () => {
  await testLoadUser(
    {
      id: [1, 2, 3],
    },
    {
      // How many tests can run at the same time
      parallel: 10,
      // How many milliseconds a test can take
      timeout: 1000,
    },
  )
})
```

The signal aborts after the timeout of the test, and also when another test fails, because the first error ends the run. The run waits until such a test has ended, so let it end soon after the abort. After a timeout, the run waits at most for the same time once more, and then goes on without the test.

A function of the platform, such as `fetch`, takes only a standard `AbortSignal`. For such a function, make an `AbortController` in your test, and abort it in `abortSignal.subscribe`. Call the function that `subscribe` returns when the test ends, because otherwise the subscription stays in memory until the run ends.

## Debugging

If a debugger is attached, it stops after an error at a `debugger` statement of the library. Then set a breakpoint in your test, and go on. The run repeats the failed variant without its `timeout`, so that you can step through its test at any pace. It does this up to 5 times. With `saveErrorVariants`, the variant is saved before the debugger stops, so you can end the program at any time. If your run has `parallel`, turn it off while you debug, because the time that you stay at a breakpoint counts for the `timeout` of the other running tests. If the debugger does not stop, check whether your IDE skips the code of libraries.

## The log

Besides the errors, a run writes into the console when it starts, every 5 seconds, and when it ends:

```
[test-variants] start, memory: 94MB
[test-variants] mode[0]: random, limitTests=100000
[test-variants] tests: 262154 (5.0s), maxTime: 0.007s, async: 0, memory: 94MB (+0.3MB)
[test-variants] tests: 533521 (10s), maxTime: 0.007s, async: 0, memory: 94MB (-0.2MB)
[test-variants] end, tests: 587534 (11s), maxTime: 0.007s, async: 0, memory: 94MB (+0.2MB)
```

`tests` is the count of the tests so far, with the time since the start. `maxTime` is the time of the longest test that has ended, and `async` counts the async ones. The number in parentheses after the memory is its change since the last line that shows it, and in the line `end` its change since the start.

If your async test hangs, the log tells for which variant. A test that has lasted for the whole time between two of these lines gets a message of its own, once:

```
[test-variants] still running after 5.0s, variant: {
  id: 2
}
test index: 1
```

With `log: false`, the run writes nothing. An object says how it writes. For example, `log: { progressInterval: 60_000, func: (_type, message) => logger.info(message) }` passes the messages to your own logger, with the line of `tests` every minute instead of every 5 seconds. The function also gets the type of each message, such as `error` or `progress`, so it can leave messages out.

## Options

These are the options of a run with their defaults, except `clockInternal`, which serves only to test this library. `null` always means the default. The comments of [types.ts](src/common/test-variants/types.ts), which your editor shows, describe each option in full, also those that stand inside of another option, such as `dir` in `saveErrorVariants`.

```ts
await testRemoveAt(
  { length: [1, 2, 3], index: [0] },
  {
    // The order of the variants: one or more of the modes forward, backward, and random
    iterationModes: [{ mode: 'forward' }],
    // How many times to go through all variants
    cycles: 1,
    // How many tests to make at most, and for how many milliseconds
    limitTests: null,
    limitTime: null,
    // Gives the seed of each test
    getSeed: null,
    // How many async tests can run at the same time. true means any number of them
    parallel: 1,
    // How many milliseconds a test can take, or a function that gives this number for its args
    timeout: null,
    // A signal of @flemist/abort-controller-fast, which ends the run when it aborts
    abortSignal: null,
    // The clock in the second argument of the tests, for example a ClockMock of @flemist/simple-utils
    clock: null,
    // Looks for the simplest error. true, or an object with options
    findBestError: false,
    // Tells whether two objects of a class of yours are the same, for example a saved one and one of your list
    equals: null,
    // Saves failed variants, and tests them first in later runs. An object with the folder
    saveErrorVariants: false,
    // With true, an attached debugger does not stop after an error
    dontPauseDebuggerOnError: false,
    // Called before and after each test, after an error, and when a mode has its turn
    onStart: null,
    onEnd: null,
    onError: null,
    onModeChange: null,
    // The log. false for none, or an object that says how to write it. By default, console.log gets the messages
    log: true,
    // How often to let timers and other events have their turn, in milliseconds. Infinity for never
    yieldInterval: 1000,
  },
)
```

The run resolves with `{ iterations, bestError }`. `iterations` is the count of the tests that have passed. A test that makes many checks in a loop of its own can return their number to have them counted instead. With `findBestError: { dontThrowIfError: true }`, the run does not reject with the `TestVariantsError` that it has found, but gives it as `bestError`. Without such an error, `bestError` is null.

## License

[Unlimited Free](LICENSE)

[npm-image]: https://img.shields.io/npm/v/@flemist/test-variants.svg
[npm-url]: https://npmjs.org/package/@flemist/test-variants
[downloads-image]: https://img.shields.io/npm/dm/@flemist/test-variants.svg
[downloads-url]: https://npmjs.org/package/@flemist/test-variants
[github-image]: https://github.com/NikolayMakhonin/test-variants/actions/workflows/test.yml/badge.svg
[github-url]: https://github.com/NikolayMakhonin/test-variants/actions
[coveralls-image]: https://coveralls.io/repos/github/NikolayMakhonin/test-variants/badge.svg
[coveralls-url]: https://coveralls.io/github/NikolayMakhonin/test-variants
