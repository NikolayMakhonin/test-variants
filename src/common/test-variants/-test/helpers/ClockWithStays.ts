import type { IClock, IClockDate, IClockTime } from '@flemist/simple-utils'
import { ClockTimeStalled } from './ClockStalled'

/**
 * A clock for the option clockInternal, by which a run can believe that a user stays in the debugger. A run takes the
 * property `time` of this option at its start for all its times. It takes it anew only when it comes to its `debugger`
 * statement, and reads it before and after this statement. So with hasStays, this clock gives another time there, which
 * passes at each reading. The time of the given clock stands still meanwhile
 */
export class ClockWithStays implements IClock {
  readonly date: IClockDate
  /** With true, the user stays at each `debugger` statement. Set it only after the run has started */
  hasStays = false
  readonly #timeOfRun: IClockTime
  readonly #timeOfStays = new ClockTimeStalled()

  constructor(clock: IClock) {
    this.date = clock.date
    this.#timeOfRun = clock.time
    this.#timeOfStays.isStalled = true
  }

  get time(): IClockTime {
    return this.hasStays ? this.#timeOfStays : this.#timeOfRun
  }
}
