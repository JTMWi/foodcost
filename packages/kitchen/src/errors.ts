/** A problem the person can fix; `field` points the screen at the input. The message is shown as is. */
export class InputError extends Error {
  readonly field: string | undefined;
  constructor(message: string, field?: string) {
    super(message);
    this.field = field;
  }
}

export const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function cleanName(raw: unknown, field = "name", what = "name"): string {
  const name = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!name) throw new InputError(`Give it a ${what}.`, field);
  if (name.length > 120) throw new InputError(`Keep the ${what} under 120 characters.`, field);
  return name;
}

/** The request clashes with what is stored now (answered with 409); the message is shown as is. */
export class ConflictError extends InputError {}
