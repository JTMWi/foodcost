import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Departments a task can be given to (instead of, or besides, a person): front of house and back of house to start with, and any a
 * business adds. A short list kept as one company setting; a task names a department by its id, so a renamed one keeps its tasks.
 */
export interface Department {
  id: string;
  name: string;
}
export const DEPARTMENTS_KEY = "tasks.departments";
export const DEFAULT_DEPARTMENTS: Department[] = [
  { id: "foh", name: "Front of house" },
  { id: "boh", name: "Back of house" },
];
const MAX = 20;

export async function getDepartments(scope: CompanyScope): Promise<Department[]> {
  const row = await scope.selectFrom("company_settings").select("value").where("key", "=", DEPARTMENTS_KEY).executeTakeFirst();
  if (!row) return DEFAULT_DEPARTMENTS;
  try {
    const list: unknown = JSON.parse(row.value);
    if (!Array.isArray(list)) return DEFAULT_DEPARTMENTS;
    return list.filter((x): x is Department => typeof x?.id === "string" && typeof x?.name === "string");
  } catch {
    return DEFAULT_DEPARTMENTS;
  }
}

/** Saves the whole list. An entry without an id is new; one that is left out is removed, and tasks given to it then have no department. */
export async function setDepartments(scope: CompanyScope, input: unknown, now = Date.now()): Promise<Department[]> {
  if (!Array.isArray(input)) throw new InputError("Send the departments as a list.", "departments");
  if (input.length > MAX)
    throw new InputError(`Keep it to ${MAX} departments.`, "departments", { key: "Keep it to {{MAX}} departments.", values: { MAX } });
  const out: Department[] = [];
  for (const x of input as { id?: unknown; name?: unknown }[]) {
    const name = typeof x?.name === "string" ? x.name.trim().replace(/\s+/g, " ") : "";
    if (!name) throw new InputError("Give each department a name.", "departments");
    if (name.length > 40) throw new InputError("Keep a department's name under 40 characters.", "departments");
    if (out.some((d) => d.name.toLowerCase() === name.toLowerCase()))
      throw new InputError(`"${name}" is on the list twice.`, "departments", { key: '"{{name}}" is on the list twice.', values: { name } });
    const id =
      typeof x.id === "string" && /^[A-Za-z0-9-]{1,40}$/.test(x.id) && !out.some((d) => d.id === x.id) ? x.id : crypto.randomUUID();
    out.push({ id, name });
  }
  const value = JSON.stringify(out);
  await scope
    .insertInto("company_settings", { key: DEPARTMENTS_KEY, value, updated_at: now })
    .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value, updated_at: now }))
    .execute();
  return out;
}

/** The department id a task may carry: one from the list, or none. */
export async function cleanDepartment(scope: CompanyScope, v: unknown): Promise<string | null> {
  if (v == null || v === "") return null;
  const found = typeof v === "string" ? (await getDepartments(scope)).find((d) => d.id === v) : undefined;
  if (!found) throw new InputError("Choose a department from the list.", "department");
  return found.id;
}
