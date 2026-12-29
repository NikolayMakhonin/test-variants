import { defineConfig, mergeConfig } from 'vitest/config'
import type { BrowserConfigOptions } from 'vitest/node'
import { playwright } from '@vitest/browser-playwright'
import configBase from './vite.config'

export default defineConfig(env => {
  const config = configBase(env)
  return mergeConfig(
    // A project with `extends: true` concatenates its include with the include of this config,
    // so this config takes no test files, and each project takes exclusively the files of its own include
    { ...config, test: { ...config.test, include: [] } },
    {
      test: {
        projects: [
          {
            extends: true,
            resolve: {
              conditions: ['node'],
            },
            test: {
              name: {
                label: 'node',
                // color: 'blue',
              },
              include: ['**/*.{test,node}.{js,ts}'],
              exclude: [
                '**/*.{long,stress,perf,manual}.{test,node}.{js,ts}',
                'src/browser/**',
              ],
              // A slow file can take a couple of minutes
              testTimeout: 2 * 60 * 1000,
              // A run lasts as long as its longest file, so more forks end it no sooner and hold more memory:
              // with 15 forks, the default of vitest on 16 threads, a run of the tests of simple-utils
              // peaked at 1406 MB, and with 6 forks at 854 MB
              maxWorkers: 6,
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['node'],
            },
            test: {
              name: {
                label: 'node-long',
              },
              include: ['**/*.{long,stress}.{test,node}.{js,ts}'],
              exclude: ['src/browser/**'],
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['browser'],
            },
            test: {
              name: {
                label: 'browser',
                // color: 'green',
              },
              include: ['**/*.{test,browser}.{js,ts}'],
              exclude: [
                '**/*.{long,stress,perf,manual}.{test,browser}.{js,ts}',
                'src/node/**',
              ],
              // A browser file can take a couple of minutes, as a slow file can
              testTimeout: 2 * 60 * 1000,
              ...BROWSER_PAGES,
              browser: createBrowserOptionsHeadless(4001),
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['browser'],
            },
            test: {
              name: {
                label: 'browser-long',
              },
              include: ['**/*.{long,stress}.{test,browser}.{js,ts}'],
              exclude: ['src/node/**'],
              ...BROWSER_PAGES,
              browser: createBrowserOptionsHeadless(4003),
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['node'],
            },
            test: {
              name: {
                label: 'node-perf',
              },
              include: ['**/*.perf.{test,node}.{js,ts}'],
              exclude: ['src/browser/**'],
              // Measurements running at the same time slow each other down
              fileParallelism: false,
              // Without it, vitest wraps a package that Node loads as CommonJS in a Proxy, whose get trap every read of
              // an import of the package goes through: a read of AbortError of @flemist/abort-controller-fast took
              // about 195 cycles there, while a bundle reads an import directly
              deps: { interopDefault: false },
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['browser'],
            },
            test: {
              name: {
                label: 'browser-perf',
              },
              include: ['**/*.perf.{test,browser}.{js,ts}'],
              exclude: ['src/node/**'],
              // Measurements running at the same time slow each other down,
              // so a run takes one browser, chosen by --browser
              fileParallelism: false,
              browser: createBrowserOptionsHeadless(4004),
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['node'],
            },
            test: {
              name: {
                label: 'node-manual',
              },
              include: ['**/*.manual.{test,node}.{js,ts}'],
              exclude: ['src/browser/**'],
            },
          },
          {
            extends: true,
            resolve: {
              conditions: ['browser'],
            },
            test: {
              name: {
                label: 'browser-manual',
              },
              include: ['**/*.manual.{test,browser}.{js,ts}'],
              exclude: ['src/node/**'],
              ...BROWSER_PAGES,
              browser: createBrowserOptionsHeadless(4005),
            },
          },
        ],
      },
    },
  )
})

// Makes a headless browser project run its files on 2 pages,
// where each page runs its files one after another in one iframe.
// With an iframe for each file, the default of vitest, each file loads the client of vitest
// and its own modules again: at its peak, a run of the tests of simple-utils with 2 pages
// took 587 MB in Chromium, 2149 MB in Firefox, and 947 MB in WebKit with an iframe for each file,
// and 390 MB, 779 MB, and 447 MB with one iframe in each page.
// A test must undo each change of a global or of the state of a module in afterEach or in finally,
// because the files of a page share them
const BROWSER_PAGES = {
  isolate: false,
  maxWorkers: 2,
}

// The headless Chromium, Firefox, and WebKit of Playwright, shared by every headless browser project
function createBrowserOptionsHeadless(port: number): BrowserConfigOptions {
  return {
    enabled: true,
    provider: playwright({
      launchOptions: {
        env: {
          ...process.env,
          // In Windows, Firefox starts in its safe mode if the Shift key is pressed at that moment, for example because
          // someone types meanwhile. The tests then pass, but their run never ends. With this variable, Firefox ignores
          // the key. Other browsers do not read the variable
          MOZ_DISABLE_SAFE_MODE_KEY: '1',
        },
        // The Firefox of Playwright records a stack for every promise, which the Firefox of a user does only while its
        // developer tools are open. Other browsers do not read this option
        firefoxUserPrefs: { 'javascript.options.asyncstack': false },
      },
    }),
    headless: true,
    ui: false,
    screenshotDirectory: './tmp/test/screenshots',
    screenshotFailures: false,
    // docs: https://vitest.dev/guide/browser/playwright
    instances: [
      { browser: 'chromium' },
      { browser: 'firefox' },
      { browser: 'webkit' },
    ],
    api: {
      // By default the server can listen only on ::1, the first address of localhost.
      // Firefox can connect to 127.0.0.1 instead, and its page.goto fails
      // with NS_ERROR_CONNECTION_REFUSED
      host: '127.0.0.1',
      port,
    },
  }
}
