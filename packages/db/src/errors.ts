/**
 * A problem the person can fix; `field` points the screen at the input. The message is shown as is.
 * Lives here because every app on the base throws it (food costing, stock, people and shifts).
 */
export class InputError extends Error {
  readonly field: string | undefined;
  /** For a message with values in it: the name of its text in the screens' catalogue and the values to put in (ADR 0015, "server messages"). */
  readonly say: Say | undefined;
  constructor(message: string, field?: string, say?: Say) {
    super(message);
    this.field = field;
    this.say = say;
  }
}

/** A message a screen can write in its own language: the name of the text and its `{{values}}`. */
export interface Say {
  key: string;
  values?: Record<string, string | number>;
}

/** The request clashes with what is stored now (answered with 409); the message is shown as is. */
export class ConflictError extends InputError {}
