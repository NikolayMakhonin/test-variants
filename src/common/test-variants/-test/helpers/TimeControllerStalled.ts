import { TimeControllerMock } from '@flemist/time-controller'

/** While isStalled, 100 ms pass after every reading of the time, as in a process that the system or a debugger stops */
export class TimeControllerStalled extends TimeControllerMock {
  isStalled = false

  now(): number {
    const time = super.now()
    if (this.isStalled) {
      this.addTime(100)
    }
    return time
  }
}
