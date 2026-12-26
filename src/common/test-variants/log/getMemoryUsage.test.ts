import { afterEach, describe, expect, it, vi } from 'vitest'
import { getMemoryUsage } from './getMemoryUsage'

/** The global objects of an environment that tell the used memory */
type Environment = {
  process?: { memoryUsage?: () => void }
  performance?: { memory?: { usedJSHeapSize: number } }
}

describe('getMemoryUsage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function test(
    { process, performance }: Environment,
    expected: number | null,
  ) {
    vi.stubGlobal('process', process)
    vi.stubGlobal('performance', performance)
    const result = getMemoryUsage()
    // Vitest itself needs these globals for expect
    vi.unstubAllGlobals()
    expect(result).toBe(expected)
  }

  function createProcess(rss: () => number) {
    function memoryUsage() {}
    memoryUsage.rss = rss
    return { memoryUsage }
  }

  const processNode = createProcess(() => 5)
  const processNodeWithoutFiles = createProcess(() => {
    throw new Error('EMFILE: too many open files')
  })
  const performanceChromium = { memory: { usedJSHeapSize: 3 } }

  it('browsers', () => {
    test({ performance: performanceChromium }, 3)
    test({ performance: {} }, null)
    test({}, null)
    // A bundler can add a process that lacks memoryUsage
    test({ process: {}, performance: performanceChromium }, 3)
    test({ process: {}, performance: {} }, null)
  })

  it('Node.js', () => {
    test({ process: processNode, performance: {} }, 5)
    test({ process: processNodeWithoutFiles, performance: {} }, null)
  })

  it('Electron, which has the globals of both, never gives the heap in place of the memory of the process', () => {
    test({ process: processNode, performance: performanceChromium }, 5)
    test(
      { process: processNodeWithoutFiles, performance: performanceChromium },
      null,
    )
  })
})
