/** Chrome-specific performance.memory API (non-standard) */
type PerformanceMemory = {
  usedJSHeapSize: number
  totalJSHeapSize: number
  jsHeapSizeLimit: number
}

/** Get current memory usage (Node.js or Chrome) */
export function getMemoryUsage(): number | null {
  // Node.js
  if (typeof process !== 'undefined' && process.memoryUsage) {
    try {
      return process.memoryUsage.rss()
    } catch {
      // In Linux, rss opens a file, which fails while the tests hold all file descriptors.
      // The run should go on then, because the memory is only shown in its log
    }
  }
  // Browser (Chrome only, non-standard)
  if (typeof performance !== 'undefined') {
    const memory = (performance as { memory?: PerformanceMemory }).memory
    if (memory) {
      return memory.usedJSHeapSize
    }
  }
  return null
}
