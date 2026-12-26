/** Only Chromium browsers have performance.memory, which no standard describes */
type PerformanceChromium = {
  memory?: { usedJSHeapSize: number }
}

/**
 * The memory in bytes that the program uses now, or null when the environment does not tell it.
 * All results in one program measure the same kind of memory, so they can be compared with each other
 */
export function getMemoryUsage(): number | null {
  // In a browser, a bundler can add a global `process` that lacks memoryUsage
  if (
    typeof process !== 'undefined' &&
    typeof process.memoryUsage === 'function'
  ) {
    try {
      return process.memoryUsage.rss()
    } catch {
      // In Linux, rss opens a file, which fails while the program holds all file descriptors that it can have.
      // This should not end a run of tests, because the memory is only shown in its log
      return null
    }
  }
  if (typeof performance !== 'undefined') {
    return (performance as PerformanceChromium).memory?.usedJSHeapSize ?? null
  }
  return null
}
