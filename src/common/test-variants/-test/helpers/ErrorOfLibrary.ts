/**
 * An error that the checks expect from the library itself. They do not have the object of the library, and know only a part of
 * its message
 */
export class ErrorOfLibrary extends Error {
  isSame(value: unknown): boolean {
    return value instanceof Error && value.message.includes(this.message)
  }
}
