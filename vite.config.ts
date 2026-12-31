import { configDefaults, defineConfig } from 'vitest/config'
import { createLogger } from 'vite'
import path from 'path'
import { constants, setPriority } from 'os'

// Run every Vitest process at the lowest priority: IDLE_PRIORITY_CLASS ("Low" in Task Manager) on Windows,
// nice 19 on Linux (WSL). Processes started afterwards inherit it
if (process.env.VITEST) {
  setPriority(constants.priority.PRIORITY_LOW)
}

const logger = createLogger()
const originalWarn = logger.warn
logger.warn = (message, ...args) => {
  // if (/...example.../.test(message)) {
  //  return
  // }
  // Function('debugger')()
  originalWarn(message, ...args)
}

// When a test fails, the library stops at its debugger statement, which the minifier removes by default
const COMPRESS_OPTIONS = { dropDebugger: false }

export default defineConfig(({ command }) => {
  return {
    plugins: [
      // The dts plugin works exclusively in builds, while its import would slow down every run of vitest
      command === 'build' &&
        import('vite-plugin-dts').then(({ default: dts }) =>
          dts({
            // Without path.resolve of vite aliases the dts plugin will not work
            rollupTypes: false,
            include: ['src/**/*.ts'],
            exclude: ['**/*.{test,node,browser}.ts', '**/-test/**'],
            // TypeScript 6 writes the declarations relative to rootDir, which defaults to the folder of tsconfig.json,
            // the parent of src, so without this setting they go to build/src/, and the entries where package.json
            // points (build/common/index.d.ts, etc) get export {} in place of their declarations
            compilerOptions: { rootDir: 'src' },
            insertTypesEntry: true,
            staticImport: true,
          }),
        ),
    ],
    resolve: {
      alias: {
        src: path.resolve('src'),
      },
    },
    ssr: {
      // Node.js itself picks the files of a package by this condition too, but vitest does not. Without it, a test gets
      // two copies of simple-utils, each with a clock and classes of its own. The code here gets the CommonJS file, and the
      // copy of this library that simple-utils imports gets the ES module file. Then `fallow mutation` loads no test that
      // imports simple-utils
      resolve: { conditions: ['module-sync'] },
    },
    build: {
      // minify: mode === 'production',
      // minify: false,
      lib: {
        entry: {
          'common/index': 'src/common/index.ts',
          'node/index': 'src/node/index.ts',
          'browser/index': 'src/browser/index.ts',
        },
      },
      rollupOptions: {
        // The entry for Node.js shares internal functions with the common one. With ssr, Vite lets the bundler add them to
        // the exports of the common entry, where users see them under names of one letter
        preserveEntrySignatures: 'strict',
        output: [
          {
            format: 'es',
            entryFileNames: '[name].mjs',
            // Vite minifies a library in this format with codegen: false too
            minify: {
              compress: COMPRESS_OPTIONS,
              mangle: true,
              codegen: false,
            },
          },
          {
            format: 'cjs',
            entryFileNames: '[name].cjs',
            // Without it, the cjs build runs in sloppy mode, while src and its tests run in strict mode
            strict: true,
            minify: { compress: COMPRESS_OPTIONS, mangle: true, codegen: true },
          },
        ],
      },
      target: 'node20',
      minify: true,
      sourcemap: false,
      outDir: 'build',
      ssr: true,
    },
    customLogger: logger,
    optimizeDeps: {
      // Prevent playwright error: Could not resolve "chromium-bidi/lib/cjs/bidiMapper/BidiMapper"
      // see: https://github.com/microsoft/playwright/issues/33031#issuecomment-2405403388
      exclude: ['chromium-bidi'],
    },
    test: {
      // Exclusions are in exclude, not negated patterns here: vitest adds include
      // to coverage.exclude. In coverage.exclude, '!**/tmp/**' excludes every file outside tmp
      include: ['**/*.{test,node,browser}.{js,ts}'],
      exclude: [
        ...configDefaults.exclude,
        '**/{tmp,temp,-tmp,-temp}/**',
        './*.ts',
      ],
      testTimeout: 10000,
      hookTimeout: 10000,

      // docs: https://vitest.dev/guide/features.html#environment-variables
      // env: loadEnv(mode, process.cwd(), ''),

      coverage: {
        provider: 'v8',
        include: ['src/**'],
        // Test files cannot be included: vitest adds test.include to coverage.exclude.
        // A negated pattern like '!**/*.test.ts' here would exclude every other file
        // see: https://github.com/vitest-dev/vitest/commit/b5268965
        exclude: ['**/{tmp,temp,-tmp,-temp}/**'],
        clean: true,
        cleanOnRerun: true,
        reportOnFailure: true,
      },
    },
  }
})
