/** A test that has started and not ended yet */
export type RunningTest = {
  /** The index of the test in the run */
  readonly index: number
  readonly args: unknown
  /** Where the list of RunningTests holds this object. Only RunningTests should change it */
  place: number
}

/**
 * The tests of a run that have started and not ended yet. A test belongs to them until its last callback has ended. Only an
 * async test can be found here, because no other code runs before the end of a sync one
 */
export class RunningTests {
  /** In any order, because the last test takes the place of each one that ends. So an end takes the same time for any count */
  readonly #list: RunningTest[] = []

  /** Adds a test, and gives the object that delete needs */
  add(index: number, args: unknown): RunningTest {
    const runningTest: RunningTest = { index, args, place: this.#list.length }
    this.#list.push(runningTest)
    return runningTest
  }

  /** Call it once for each test, with the object from add */
  delete({ place }: RunningTest): void {
    const last = this.#list[this.#list.length - 1]
    this.#list[place] = last
    last.place = place
    this.#list.pop()
  }

  /** Gives the test with the lowest index from indexMin on, which has started before the others. Without one, gives null */
  findFirst(indexMin: number): RunningTest | null {
    let result: RunningTest | null = null
    for (let i = 0, len = this.#list.length; i < len; i++) {
      const runningTest = this.#list[i]
      const { index } = runningTest
      if (index >= indexMin && (result == null || index < result.index)) {
        result = runningTest
      }
    }
    return result
  }
}
