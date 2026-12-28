/**
 * Comprehensive test verifying all README-documented functionality
 *
 * Each test verifies actual behavior, not just that options are accepted
 */

import { delay, withTimeout } from '@flemist/simple-utils'
import { describe, it, expect } from 'vitest'
import {
  createTestVariants,
  type TestVariantsTest,
  TimeoutError,
} from 'src/node'

describe('README comprehensive node', () => {
  it('types: the test function has an exported type, and a run is a promise', async () => {
    const test: TestVariantsTest<{ a: number }> = ({ a }) => a

    const iterations = await createTestVariants(test)({ a: [1, 2] })({
      log: false,
    }).then(o => o.iterations)
    expect(iterations).toBe(3)
  })

  // region saveErrorVariants

  it('saveErrorVariants: false turns it off', async () => {
    const calls: number[] = []
    const run = createTestVariants(({ a }: { a: number }) => {
      calls.push(a)
      if (a === 2) throw new Error('error at 2')
    })({ a: [1, 2, 3] })

    await expect(run({ log: false, saveErrorVariants: false })).rejects.toThrow(
      'error at 2',
    )
    expect(calls).toEqual([1, 2])
  })

  it('saveErrorVariants: saves error variant to file and replays on next run', async () => {
    const fs = await import('fs/promises')
    const path = await import('path')
    const testDir = path.join(
      process.cwd(),
      `-tmp/-test/readme-comprehensive/save-replay/${process.pid}`,
    )

    // Clean up before test
    await fs.rm(testDir, { recursive: true, force: true })
    await fs.mkdir(testDir, { recursive: true })

    const callsRun1: number[] = []
    const callsRun2: number[] = []

    // First run: error occurs and is saved
    // Use Node version which includes createSaveErrorVariantsStore
    const testVariants1 = createTestVariants(({ a }: { a: number }) => {
      callsRun1.push(a)
      if (a === 3) throw new Error('error at 3')
    })

    await testVariants1({ a: [1, 2, 3, 4, 5] })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: { dir: testDir },
    })

    // Verify file was created
    const files = await fs.readdir(testDir)
    expect(files.length).toBe(1)
    expect(files[0]).toMatch(/\.json$/)

    // Second run: saved variant is replayed first
    // useToFindBestError enables replay without throwing (adds error to findBestError constraints)
    const testVariants2 = createTestVariants(({ a }: { a: number }) => {
      callsRun2.push(a)
      if (a === 3) throw new Error('error at 3')
    })

    await testVariants2({ a: [1, 2, 3, 4, 5] })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: {
        dir: testDir,
        useToFindBestError: true,
      },
    })

    // Saved variant (a=3) should be checked first during replay
    expect(callsRun2[0]).toBe(3)

    // Clean up
    await fs.rm(testDir, { recursive: true, force: true })
  })

  it('saveErrorVariants.attemptsPerVariant: retries saved variant multiple times when no error', async () => {
    const fs = await import('fs/promises')
    const path = await import('path')
    const testDir = path.join(
      process.cwd(),
      `-tmp/-test/readme-comprehensive/attempts/${process.pid}`,
    )

    await fs.rm(testDir, { recursive: true, force: true })
    await fs.mkdir(testDir, { recursive: true })

    // First run: create error file at a=2
    const testVariants1 = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) throw new Error('error')
    })

    await testVariants1({ a: [1, 2, 3] })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: { dir: testDir },
    })

    // Second run: saved variant (a=2) NO LONGER throws
    // attemptsPerVariant determines how many times replay tries before moving on
    const callsForA2: number[] = []
    const testVariants2 = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) {
        callsForA2.push(a)
        // No error - test passes now
      }
    })

    await testVariants2({ a: [1, 2, 3] })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: {
        dir: testDir,
        attemptsPerVariant: 5,
        useToFindBestError: true,
      },
    })

    // attemptsPerVariant=5 means replay tries 5 times, then normal iteration runs once more
    // Total calls for a=2: 5 (replay) + 1 (normal iteration) = 6
    expect(callsForA2.length).toBe(6)

    await fs.rm(testDir, { recursive: true, force: true })
  })

  it('saveErrorVariants.argsToJson and jsonToArgs: custom serialization', async () => {
    const fs = await import('fs/promises')
    const path = await import('path')
    const testDir = path.join(
      process.cwd(),
      `-tmp/-test/readme-comprehensive/custom-serialization/${process.pid}`,
    )

    await fs.rm(testDir, { recursive: true, force: true })
    await fs.mkdir(testDir, { recursive: true })

    type CustomArg = { id: number; data: string }

    // First run: save with custom serialization
    const testVariants1 = createTestVariants(({ a }: { a: CustomArg }) => {
      if (a.id === 2) throw new Error('error')
    })

    await testVariants1({
      a: [
        { id: 1, data: 'one' },
        { id: 2, data: 'two' },
        { id: 3, data: 'three' },
      ],
    })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: {
        dir: testDir,
        argsToJson: args => ({ customA: args.a.id }),
      },
    })

    // Verify custom format in file
    // argsToJson returns { customA: ... } which is stored directly, not wrapped
    const files = await fs.readdir(testDir)
    const content = await fs.readFile(path.join(testDir, files[0]), 'utf-8')
    const parsed = JSON.parse(content)
    expect(parsed.customA).toBe(2)

    // Second run: load with custom deserialization
    const loadedArgs: CustomArg[] = []
    const testVariants2 = createTestVariants(({ a }: { a: CustomArg }) => {
      loadedArgs.push(a)
      if (a.id === 2) throw new Error('error')
    })

    await testVariants2({
      a: [
        { id: 1, data: 'one' },
        { id: 2, data: 'two' },
        { id: 3, data: 'three' },
      ],
    })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: {
        dir: testDir,
        argsToJson: args => ({ customA: args.a.id }),
        jsonToArgs: json => ({ a: { id: json.customA, data: 'restored' } }),
        useToFindBestError: true,
        extendTemplates: true,
      },
    })

    // First call is from replay, using jsonToArgs to restore from saved file
    expect(loadedArgs[0]).toEqual({ id: 2, data: 'restored' })

    await fs.rm(testDir, { recursive: true, force: true })
  })

  it('saveErrorVariants.getFilePath: custom file path generation', async () => {
    const fs = await import('fs/promises')
    const path = await import('path')
    const testDir = path.join(
      process.cwd(),
      `-tmp/-test/readme-comprehensive/custom-path/${process.pid}`,
    )

    await fs.rm(testDir, { recursive: true, force: true })
    await fs.mkdir(testDir, { recursive: true })

    const testVariants = createTestVariants(({ a }: { a: number }) => {
      if (a === 2) throw new Error('error')
    })

    await testVariants({ a: [1, 2, 3] })({
      log: false,
      findBestError: { dontThrowIfError: true },
      saveErrorVariants: {
        dir: testDir,
        getFilePath: () => 'custom-error-file.json',
      },
    })

    const files = await fs.readdir(testDir)
    expect(files).toContain('custom-error-file.json')

    await fs.rm(testDir, { recursive: true, force: true })
  })

  it('saveErrorVariants.useToFindBestError: uses saved errors as initial constraints', async () => {
    const fs = await import('fs/promises')
    const path = await import('path')
    const testDir = path.join(
      process.cwd(),
      `-tmp/-test/readme-comprehensive/use-to-find-best/${process.pid}`,
    )

    await fs.rm(testDir, { recursive: true, force: true })
    await fs.mkdir(testDir, { recursive: true })

    // First run: save error at a=3, b=3
    const testVariants1 = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        if (a === 3 && b === 3) throw new Error('error')
      },
    )

    await testVariants1({ a: [1, 2, 3], b: [1, 2, 3] })({
      log: false,
      findBestError: {
        dontThrowIfError: true,
        limitArgOnError: true,
      },
      saveErrorVariants: { dir: testDir },
    })

    // Second run: useToFindBestError should constrain search space
    const callsRun2: { a: number; b: number }[] = []
    const testVariants2 = createTestVariants(
      ({ a, b }: { a: number; b: number }) => {
        callsRun2.push({ a, b })
        if (a >= 2 && b >= 2) throw new Error('error')
      },
    )

    await testVariants2({ a: [1, 2, 3, 4, 5], b: [1, 2, 3, 4, 5] })({
      log: false,
      findBestError: {
        dontThrowIfError: true,
        limitArgOnError: true,
      },
      saveErrorVariants: {
        dir: testDir,
        useToFindBestError: true,
      },
    })

    // The replay fails at (3, 3), so the iteration runs only variants with a <= 3 and b <= 3
    // It ends at its first error (2, 2), because all variants before that one have run
    expect(callsRun2).toEqual([
      { a: 3, b: 3 },
      { a: 1, b: 1 },
      { a: 1, b: 2 },
      { a: 1, b: 3 },
      { a: 2, b: 1 },
      { a: 2, b: 2 },
    ])

    await fs.rm(testDir, { recursive: true, force: true })
  })

  // endregion

  // region timeout

  it('timeout: the error is an instance of the exported TimeoutError, like that of withTimeout in a test', async () => {
    const testWithDelay = createTestVariants(() => delay(50))
    await expect(
      testWithDelay({ a: [1] })({ log: false, timeout: 10 }),
    ).rejects.toBeInstanceOf(TimeoutError)

    const testWithTimeout = createTestVariants(() =>
      withTimeout(() => delay(50), { timeout: 10 }),
    )
    await expect(
      testWithTimeout({ a: [1] })({ log: false }),
    ).rejects.toBeInstanceOf(TimeoutError)
  })

  // endregion
})
