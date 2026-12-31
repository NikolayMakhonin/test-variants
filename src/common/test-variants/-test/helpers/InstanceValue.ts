import type { ObjectValue } from '../types'

/** A value as an object of a class. For a run, it is the same only as itself, unless the option equals says otherwise */
export class InstanceValue implements ObjectValue {
  readonly value: number

  constructor(value: number) {
    this.value = value
    Object.freeze(this)
  }
}
