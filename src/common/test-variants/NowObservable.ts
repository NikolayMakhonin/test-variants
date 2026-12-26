import {
  clockReal,
  type IClock,
  type IObservable,
  Subject,
} from '@flemist/simple-utils'

export class NowObservable implements IObservable<number> {
  private readonly _clock: IClock
  private readonly _subject: Subject<number>
  private _interval: number
  private _timer: any

  constructor(interval: number, clock?: null | IClock) {
    this._interval = interval
    this._clock = clock ?? clockReal
    this._subject = new Subject({
      startStopNotifier: () => {
        this.update()
        return () => {
          this._clock.time.clearTimeout(this._timer)
          this._timer = null
        }
      },
    })
  }

  private update(): void {
    // Before the emit, because a callback can unsubscribe the last subscriber,
    // which has to clear this timer
    this._timer = this._clock.time.setTimeout(
      () => this.update(),
      this._interval,
    )
    this._subject.emit(this._clock.time.value())
  }

  get interval(): number {
    return this._interval
  }
  set interval(value: number) {
    this._interval = value
    if (this._timer) {
      this._clock.time.clearTimeout(this._timer)
      this.update()
    }
  }

  subscribe(callback: (value: number) => void): () => void {
    return this._subject.subscribe(callback)
  }
}
