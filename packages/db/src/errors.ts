/**
 * A problem the person can fix; `field` points the screen at the input. The message is shown as is.
 * Lives here because every app on the base throws it (food costing, stock, people and shifts).
 */
export class InputError extends Error {
  readonly field: string | undefined;
  constructor(message: string, field?: string) {
    super(message);
    this.field = field;
  }
}

/** The request clashes with what is stored now (answered with 409); the message is shown as is. */
export class ConflictError extends InputError {}
