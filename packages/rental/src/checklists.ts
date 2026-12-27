import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * What to check when an item goes out and comes back (ADR 0044, phase 3). A list per category; the row with no category is the list
 * for every other item, and when the business has made none, the built-in list below holds. An answer keeps the words it was given
 * under, so changing a list later never rewrites an old hand-over.
 */
export interface CheckItem {
  id: string;
  label: string;
}
export const CHECKLIST_ITEMS_MAX = 30;
export const DEFAULT_CHECKS: readonly CheckItem[] = [
  { id: "clean", label: "Clean and not damaged" },
  { id: "parts", label: "All parts and accessories are there" },
  { id: "works", label: "Works as it should" },
];

export interface Checklist {
  category: string | null;
  items: CheckItem[];
  isDefault: boolean;
}

function parse(raw: string): CheckItem[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is CheckItem => !!x && typeof x.id === "string" && typeof x.label === "string") : [];
  } catch {
    return [];
  }
}

/** The list that holds for a category: its own, else the one for the rest, else the built-in one. */
export async function checklistFor(scope: CompanyScope, category: string | null): Promise<Checklist> {
  const rows = await scope.selectFrom("rental_checklists").select(["category", "items"]).execute();
  const own = category === null ? undefined : rows.find((r) => r.category === category);
  const rest = rows.find((r) => r.category === null);
  const hit = own ?? rest;
  return hit
    ? { category: hit.category, items: parse(hit.items), isDefault: false }
    : { category: null, items: [...DEFAULT_CHECKS], isDefault: true };
}

export async function listChecklists(scope: CompanyScope): Promise<Checklist[]> {
  const rows = await scope.selectFrom("rental_checklists").select(["category", "items"]).orderBy("category").execute();
  return rows.map((r) => ({ category: r.category, items: parse(r.items), isDefault: false }));
}

/** Makes or replaces the list of a category (null = the rest). A label that is already there keeps its id. */
export async function saveChecklist(scope: CompanyScope, category: unknown, items: unknown, now = Date.now()): Promise<void> {
  let cat: string | null = null;
  if (category !== null && category !== undefined && category !== "") {
    if (typeof category !== "string") throw new InputError("The category must be text.", "category");
    cat = category.trim() || null;
    if (cat && cat.length > 60) throw new InputError("Keep the category to 60 characters or fewer.", "category");
  }
  if (!Array.isArray(items) || items.length === 0) throw new InputError("Add at least one thing to check.", "items");
  if (items.length > CHECKLIST_ITEMS_MAX) throw new InputError(`A list can have up to ${CHECKLIST_ITEMS_MAX} things to check.`, "items");
  const old = await scope
    .selectFrom("rental_checklists")
    .select(["id", "items"])
    .where("category", cat === null ? "is" : "=", cat)
    .executeTakeFirst();
  const known = new Map((old ? parse(old.items) : []).map((i) => [i.label, i.id]));
  const seen = new Set<string>();
  const clean: CheckItem[] = items.map((raw) => {
    const label = typeof raw === "string" ? raw : (raw as { label?: unknown } | null)?.label;
    if (typeof label !== "string" || !label.trim()) throw new InputError("Every line needs words.", "items");
    const text = label.trim();
    if (text.length > 120) throw new InputError("Keep each line to 120 characters or fewer.", "items");
    if (seen.has(text)) throw new InputError("A line is there twice.", "items");
    seen.add(text);
    return { id: known.get(text) ?? crypto.randomUUID().slice(0, 8), label: text };
  });
  const json = JSON.stringify(clean);
  if (old) await scope.updateTable("rental_checklists").set({ items: json, updated_at: now }).where("id", "=", old.id).execute();
  else await scope.insertInto("rental_checklists", { id: crypto.randomUUID(), category: cat, items: json, updated_at: now }).execute();
}

export async function removeChecklist(scope: CompanyScope, category: string | null): Promise<void> {
  await scope
    .deleteFrom("rental_checklists")
    .where("category", category === null ? "is" : "=", category)
    .execute();
}
