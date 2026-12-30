import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFile } from 'child_process'
import * as fs from 'fs'
import { createRequire } from 'module'
import * as path from 'path'
import { pathToFileURL } from 'url'
import { promisify } from 'util'

const execFileAsync = promisify(execFile)

const OUT_DIR = path.resolve('-tmp/-test/build', String(process.pid))
const VITE_CLI = path.resolve('node_modules/vite/bin/vite.js')
const ENTRIES = ['common', 'node', 'browser']

describe('build', { timeout: 2 * 60 * 1000 }, () => {
  beforeAll(
    async () => {
      await execFileAsync(
        process.execPath,
        [VITE_CLI, 'build', '--outDir', OUT_DIR, '--logLevel', 'silent'],
        { env: { ...process.env, NODE_ENV: 'production' } },
      )
    },
    // The build takes 6 s alone, but took more than 2 minutes beside heavy work of other programs
    10 * 60 * 1000,
  )

  afterAll(async () => {
    await fs.promises.rm(OUT_DIR, { recursive: true, force: true })
  })

  /** Gives the text of each built file whose path matches the pattern. The keys are the paths */
  async function readBuiltFiles(pattern: RegExp): Promise<Map<string, string>> {
    const files = await fs.promises.readdir(OUT_DIR, { recursive: true })
    const result = new Map<string, string>()
    for (const file of files.filter(o => pattern.test(o))) {
      result.set(
        file,
        await fs.promises.readFile(path.join(OUT_DIR, file), 'utf8'),
      )
    }
    return result
  }

  it('cjs and esm entries export the public names alone', async () => {
    const names = new Set([
      'createTestVariants',
      'TestVariantsError',
      'TimeoutError',
    ])
    const require = createRequire(import.meta.url)
    for (let i = 0; i < ENTRIES.length; i++) {
      const entry = path.join(OUT_DIR, ENTRIES[i])
      const namesCjs = Object.keys(
        require(path.join(entry, 'index.cjs')) as object,
      )
      const { stdout } = await execFileAsync(process.execPath, [
        '-e',
        `import(${JSON.stringify(pathToFileURL(path.join(entry, 'index.mjs')).href)})
          .then(o => console.log(JSON.stringify(Object.keys(o))))`,
      ])
      expect(new Set(namesCjs)).toEqual(names)
      expect(new Set(JSON.parse(stdout) as string[])).toEqual(names)
    }
  })

  it('cjs and esm code sets no global, as sideEffects of package.json promises', async () => {
    const files = await readBuiltFiles(/\.[cm]?js$/u)
    expect(files.size).toBeGreaterThanOrEqual(ENTRIES.length * 2)
    const filesWithGlobals = Array.from(files)
      .filter(([, code]) => /\bglobalThis\.[\w$]+\s*=(?!=)/u.test(code))
      .map(([file]) => file)
    expect(filesWithGlobals).toEqual([])
  })

  it('every entry has its declarations', async () => {
    for (let i = 0; i < ENTRIES.length; i++) {
      const text = await fs.promises.readFile(
        path.join(OUT_DIR, ENTRIES[i], 'index.d.ts'),
        'utf8',
      )
      expect(text).toMatch(/^export \* from /mu)
    }
  })

  it('every cjs file runs in strict mode, as the ES modules of its source do', async () => {
    const files = await readBuiltFiles(/\.c?js$/u)
    expect(files.size).toBeGreaterThanOrEqual(ENTRIES.length)
    const sloppyFiles = Array.from(files)
      .filter(([, code]) => !code.startsWith('"use strict";'))
      .map(([file]) => file)
    expect(sloppyFiles).toEqual([])
  })

  it('cjs and esm code stops at a debugger statement', async () => {
    for (const pattern of [/\.c?js$/u, /\.mjs$/u]) {
      const files = await readBuiltFiles(pattern)
      const codes = Array.from(files.values())
      expect(codes.some(o => /\bdebugger\b/u.test(o))).toBe(true)
    }
  })

  it('contains no test files', async () => {
    const files = await readBuiltFiles(
      /\.(?:test|node|browser)\.|[\\/]-test[\\/].*\./u,
    )
    expect(Array.from(files.keys())).toEqual([])
  })
})
