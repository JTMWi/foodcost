import { ConflictError, InputError } from "@foodcost/db";

// The two errors every app on the base throws are in @foodcost/db; kept here under the names kitchen code uses.
export { ConflictError, InputError };

export const nameKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function cleanName(raw: unknown, field = "name", what = "name"): string {
  const name = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!name) throw new InputError(`Give it a ${what}.`, field, { key: "Give it a {{what}}.", values: { what } });
  if (name.length > 120)
    throw new InputError(`Keep the ${what} under 120 characters.`, field, {
      key: "Keep the {{what}} under 120 characters.",
      values: { what },
    });
  return name;
}
