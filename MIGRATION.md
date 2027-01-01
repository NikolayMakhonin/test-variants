# Migration guide

This guide lists only the changes after which your code still compiles and passes the type check, but works differently. Search it for the names of the options that you use, and check the places of your code that use them. The first two entries concern every use of `createTestVariants`.

## From version 5 to 6

### Parameter templates

This entry concerns the parameters whose values you list in an array, for example `items: [[3, 1, 2], []]`. If a function returns the values of a parameter, this entry does not concern it.

Your test now gets exactly the values that you list. In version 5 it got copies of the plain objects and arrays among them, which were made once for each run. So check two things:

- If your test changes an object or an array that it gets, it now changes your own one, and the next run that uses the same object gets it changed. Copy it in the test before you change it, for example `const sorted = [...items].sort()`.
- If you list `undefined`, your test now gets `undefined`. In version 5 it got `null`, also for `undefined` inside of a plain object or an array. If your test checks such a value by `=== null`, check it by `=== undefined`.

If you use `saveErrorVariants`, the second change also concerns some of the files that version 5 has saved. If the test failed for a variant with `undefined`, its file contains `null` instead. The run now skips this file, because you do not list `null`. The log shows `replay skipped, args not in template` and the path of the file. Remove this `null` from the file together with its name, for example change `{ "a": null, "b": 2 }` to `{ "b": 2 }`.

### The error of a run, `bestError`

This entry concerns code that looks at the error with which a run rejects, for example `await expect(run).rejects.toThrow(MyError)`, or a `catch` that reads a property of the error.

If a test fails, the run now rejects with a `TestVariantsError`. Its message begins with the message of the error of your test, and then tells the args of the failed test and its index, counted from 0. The error of your test is its `cause`. Version 5 rejected with the error of your test itself. So check three things:

- If your code checks the class of the error, or compares it with an error of yours, check its `cause` instead, for example `expect(error.cause).toBeInstanceOf(MyError)`.
- If your code reads a property that your own error has, such as `error.code`, read it from `error.cause`.
- If your code compares the whole message, compare the message of `error.cause`. A check that looks for a part of the message, such as `rejects.toThrow('not found')`, works as before.

An error that `onStart` throws, or that `onEnd` throws after a test that has passed, comes in the same way, as the `cause` of a `TestVariantsError`. Every other error comes as it is: the reason of an abort, and an error of `onModeChange`, of `getSeed`, or of a function that returns the values of a parameter, unless a test has failed before it.

If a test fails, and then `onEnd` or `onError` throws an error too, the run now rejects with the error of the test. Version 5 rejected with the error of the function. So if your `onError` throws an error of its own to replace that of the test, the run no longer rejects with it. It is now in the list `laterErrors` of the `TestVariantsError`, and its message stands at the end of the message of this error. With `findBestError`, the run goes on after a test has failed. If `onModeChange`, `getSeed`, or a function that returns the values of a parameter throws then, its error comes in the same way.

With `dontThrowIfError`, `bestError` is now this `TestVariantsError` too. In version 5 it was an object with the fields `error`, `args`, and `tests`. So a comparison of `bestError` with such an object now fails. Compare `bestError.cause`, `bestError.args`, and `bestError.testIndex` instead.

With `dontThrowIfError`, the run also no longer rejects if the test fails for a variant that `saveErrorVariants` has saved. The error now comes as `bestError`, like every other error of a test. So check `bestError` after the run, for example by `expect(bestError).toBeNull()`. Otherwise nothing tells you that a saved variant still fails.

### Functions that return the values of a parameter

This entry concerns runs in which a function returns the values of a parameter, for example `index: ({ length }) => ...`. Such a function can use only the parameters that stand before its own one in the templates. If it reads another one, the run now rejects with an error that names both. In version 5 the function got `undefined` for it, or in the mode `random` its value in the variant before, so the run could test other variants than you wanted. Put the parameter that the function needs before its own one.

### Empty lists of values, `limitTime`

This entry concerns runs that may test nothing.

If the values that you list give no variant, for example because you compute a list and it comes out empty, the run now rejects. Version 5 passed without a test. If an empty list is right in your case, leave out the run for it, for example `if (items.length > 0) await testItem({ item: items })`.

A run with `saveErrorVariants` and `limitTime` now also rejects if the tests of the saved variants take longer than `limitTime`, because then no time is left for the other variants. Version 5 passed without testing any of them. So raise `limitTime`. If the run should test only the saved variants, set `limitTests: 0`.

### `parallel`

This entry concerns runs that have no `findBestError`, and `parallel` greater than 1 or `true`. If a test fails, the run now starts no other tests. It waits for the tests that are running, and the test that failed first gives the error of the run. Version 5 went on with the other variants, one at a time, until another test failed or no variants were left. If you need the results of the other variants after an error, catch the errors inside your test and collect them.

### `iterationModes`

If all modes of a run are `random` and you have set `cycles` in the options of the run, the run now ends when each mode has had so many turns. For example, `cycles: 1` with `iterationModes: [{ mode: 'random', limitTests: 1000 }]` makes 1000 tests. Version 5 ignored `cycles` then, and went on until `limitTests` or `limitTime` of the run. If your run should do so too, remove `cycles`.

A mode with a 0 in its options, such as `limitTests: 0`, makes no test. If this concerns all modes `forward` and `backward` of a run that also has a mode `random`, the run now tests by the mode `random` alone, as if it had only this one. Version 5 made no test at all then, and passed. So give such a run a limit, as the list below says.

The rest of this entry concerns the mode `random` in runs where a function returns the values of a parameter, and sometimes returns an empty array. Version 5 could end this mode early by chance. A run then made, for example, 30 tests instead of 1000, and passed. Now the mode makes all tests that the limits allow. So check two things:

- If all modes of a run are `random`, set `cycles`, `limitTests`, or `limitTime` in the options of the run, next to `iterationModes`. Without them, the run now never ends as long as the tests pass. The limits inside of a mode do not end the run, they only switch it to the next mode.
- Such runs can take longer than in version 5. If yours takes too long, lower its limits.

### `limitArgOnError`

This entry concerns runs with `findBestError` and `limitArgOnError` in which a function returns the values of a parameter.

After an error, `limitArgOnError` leaves out the values of a parameter that come after its value in the failed variant. Version 5 did this by the position of the failed value, also if the function returned another list. For example, if the test failed with the first value of one list, the run then tested only the first value of each other list, whatever it was. Now the run does this only in a list that has the same values in the same order as the list of the failed variant. In every other list it tests all values, also if `limitArgOnError` is a function.

So if your function returns different lists, an error in one list no longer limits the others, and the search for the best error can take more tests. If it takes too many, set `nearBestError: true` in the mode `random`. Or use a parameter that has the same values in each variant, for example the position `level: [0, 1, 2]`, and compute the value from it in your test.

### `equals`

This entry concerns runs whose `findBestError` has the option `equals`.

`equals` now stands in the options of the run, next to `findBestError`. Inside of `findBestError`, the run ignores it. TypeScript reports the old place only if you write it in the call itself, not if you keep your options in a variable. So move it. Without it, a run with `saveErrorVariants` skips the saved variants that hold objects of your classes, and only the log says so.

If your parameters have only arrays and plain objects, you can remove `equals`, because the run now finds the saved ones by their content. Keep it if two of them should count as the same although their content differs.

### `saveErrorVariants`

If a saved file has a parameter that your test no longer has, the run now rejects before its first test. The error names each such file and these parameters. Version 5 skipped such files, and only the log said so. Remove the parameters from the files, or delete the files. If the files belong to another test, give each test a folder of its own.

If you use `getFilePath`, it now has to give a file directly in `dir`, not in a folder inside it, and the name has to end with `.json`. Otherwise the run rejects before its first test. Version 5 saved other files too, but no later run read them. So if yours gives another path, change it.

With `findBestError`, each better error that a run finds now gets a file of its own. Version 5 kept one file for each run, that of the best error. If you want this again, let `getFilePath` make the name from the date of the run, because it is the same at each call in one run. With a fixed name, the file of each run would replace that of the run before:

```ts
getFilePath: ({ dateStart }) => `${dateStart.getTime()}.json`,
```

If you use `extendTemplates`, the run still tests the saved variants with values that you no longer list. But it no longer adds these values to your lists. Version 5 then also tested them together with the values of the other parameters. If you want this too, add the values to your lists.

If you use `jsonToArgs`, it now gets values that JSON cannot hold, such as a `Date`, a `Map`, or `Infinity`, as they were before the save. Version 5 gave it what JSON makes of them, for example a text for a `Date` and `null` for `Infinity`. From files that version 5 has saved, it still gets this. So if your function turns the text into a `Date`, let it also take a `Date`, as `new Date(date)` does.

### `onStart`, `onEnd`, `onError`, `onModeChange`

If one of these functions returns a promise, as every async function does, the run now waits for this promise before it goes on. Version 5 did not wait. So if the promise waits for something that comes later in the run, the run now never ends. If the promise rejects, this now has the same effect as an error that the function throws. In version 5 it was an unhandled rejection.

If the run must not wait for your promise, do not return it, and handle its errors yourself:

```ts
onEnd: ({ args }) => {
  sendStatistics(args).catch(console.error)
}
```

### `onEnd`

If `onEnd` throws after a test that has passed, for example because it checks the result, this error ends the run, as in version 5. If the test was not async, version 5 also called `onEnd` again, and then `onError`, with this error. This no longer happens. If your `onError` must get such an error, move the check from `onEnd` into your test.

### `onError`

`onError` is no longer called for a test that fails after the run has been aborted. A run is aborted by your `abortSignal`, and also by the first error if it has `parallel` greater than 1 or `true`, and no `findBestError`. This also aborts the signals of the tests that are running at this moment, so a test can fail then although nothing is wrong with it. Version 5 called `onError` for each such failure, and wrote the error into the log.

If your `onError` does something that every failed test needs, for example closes what the test has opened, do it in `onEnd`. The run calls `onEnd` for these tests too, and passes their `error` to it.

### `onModeChange`

- `onModeChange` is called only when a mode begins. If a run ended by itself, not by a limit or an error, version 5 called the function once more at the end, as if the first mode began again. If your code needs this last call, for example to print the results of the last mode, do this after the run instead.
- If there are variants that `saveErrorVariants` has saved, the run first tests them. The first call now comes after these tests. In version 5 it came before them. If your test or another callback needs something that `onModeChange` creates, create it also before the run.
- The number `tests` that `onModeChange` gets now includes the tests of the saved variants, as the `testIndex` that `onStart`, `onEnd`, and `onError` get does. In version 5 it did not include them. If you need the number without them, subtract the `tests` of the first call.

### `timeController`, `timeControllerInternal`

These options are now called `clock` and `clockInternal`, and they take a clock of `@flemist/simple-utils`, such as `ClockMock`, instead of a time controller. TypeScript reports an old name only if you write it in the call itself. If you keep your options in a variable, it reports nothing, and the run ignores the old name and uses the real time. So search your code for both names.

### `GC_Iterations`, `GC_IterationsAsync`, `GC_Interval`

One option, `yieldInterval`, takes the place of these three. It does what `GC_Interval` did in version 5: each time after this many milliseconds, the run waits until timers and other events have had their turn. The run now ignores the old names, and waits after each second by default. TypeScript reports an old name only if you write it in the call itself, not if you keep your options in a variable. So search your code for the three names:

- If you have set one of them to a small number, because timers or other events must come often during the run, set `yieldInterval` to a small number of milliseconds instead.
- If you have set all three to 0, so that the run never waits, set `yieldInterval` to `Infinity` instead.
- In all other cases, remove the old names.

### `log`, `pauseDebuggerOnError`, `includeErrorVariant`

This entry concerns options that you keep in a variable. In the call itself, TypeScript reports each of these changes.

The run now ignores these options:

- `replay`, `start`, `progress`, `completed`, `error`, and `modeChange` inside of `log`. TypeScript does not report them if `func`, `format`, or `debug` stands beside them. For example, with `log: { func, start: false }`, your function now gets the message about the start too. Leave messages out by `func` instead, which gets the type of each message, for example `func: (type, message) => { if (type !== 'start') console.log(message) }`. In place of `progress: 60_000`, write `progressInterval: 60_000`, and in place of `progress: false`, write `progressInterval: Infinity`.
- `pauseDebuggerOnError: false`. An attached debugger now stops after an error again. Write `dontPauseDebuggerOnError: true` instead.
- `includeErrorVariant: true` inside of `findBestError`. After an error, the search no longer tests the failed variant again, and no other option makes it do so. Remove this option.

### `timeout`, `TimeoutError`

An async test that takes longer than its `timeout` now always fails with a `TimeoutError`. Version 5 checked the time only once in 100 ms, so a test that ended before the next check passed. For example, a test of 90 ms passed with `timeout: 20`. If your tests need more time, raise `timeout`.

After the timeout, the run now waits until the test has ended, but at most for the same time once more. Version 5 did not wait. So if your test goes on after its signal has aborted, the run rejects later, for example 8 seconds after the start of the test with `timeout: 4000`. If your test framework stops the test before that, as vitest does after 5 seconds in Node.js by default, its report does not tell which variant has failed. Then set the timeout of the framework to more than twice the `timeout`, or let your test end when its signal aborts.

If your test throws an error of its own because the timeout has aborted its signal, the test now always fails with the `TimeoutError`. In version 5 the test could fail with your error. It is now in the list `laterErrors` of the `TestVariantsError`, and its message stands at the end of the message of this error. So if your code checks for your error, look for it there.

`TimeoutError` is now the class of `@flemist/simple-utils`. If your code checks whether the error of a test is an `instanceof TimeoutError`, this is now also true for a timeout of that package inside of your test, for example of its `withTimeout`. In version 5 it was true only for the option `timeout`. If you need to tell the two apart, look at the message of this error: for the option `timeout`, it begins with `[test-variants]`.
