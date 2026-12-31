import {
  ClockDateMock,
  ClockTimeMock,
  type IClock,
} from '@flemist/simple-utils'

/** Like ClockMock, but its time can stall */
export class ClockStalled implements IClock {
  readonly time = new ClockTimeStalled()
  // fallow-ignore-next-line unused-class-member -- IClock requires a date, although no test reads this one
  readonly date = new ClockDateMock({ clockTime: this.time })
}

/** Like ClockTimeMock, but it can stall */
export class ClockTimeStalled extends ClockTimeMock {
  /** With true, 100 ms pass after every value(), as in a process that the system or a debugger stops */
  isStalled = false

  override value(): number {
    const time = super.value()
    if (this.isStalled) {
      this.addValue(100)
    }
    return time
  }
}
