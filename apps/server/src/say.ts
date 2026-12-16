import { InputError } from "@foodcost/db";

/** What a message that can be written in another language adds to an error answer: `say` (name of the text and its values), else nothing. */
export const sayOf = (err: unknown): { say?: NonNullable<InputError["say"]> } =>
  err instanceof InputError && err.say ? { say: err.say } : {};
