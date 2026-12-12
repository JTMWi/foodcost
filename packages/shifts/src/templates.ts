import { createRow, deleteRow, InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { placeWeek, weekOf, type Placed } from "./shifts.ts";
import { dayOf } from "./time.ts";

/*
 * Templates: a week of a site's shifts kept under a name, to lay over an empty week later. A template is a
 * copy: changing the week it was saved from afterwards doesn't change it.
 */
export interface TemplateView {
  id: string;
  siteId: string;
  name: string;
  shifts: number;
  createdAt: number;
}
function read(json: string): Placed[] {
  try {
    const list = JSON.parse(json) as Placed[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function listTemplates(scope: CompanyScope, siteId?: string | null): Promise<TemplateView[]> {
  let q = scope.selectFrom("roster_templates").select(["id", "site_id", "name", "shifts", "created_at"]);
  if (siteId) q = q.where("site_id", "=", siteId);
  return (await q.execute())
    .map((r) => ({ id: r.id, siteId: r.site_id, name: r.name, shifts: read(r.shifts).length, createdAt: Number(r.created_at) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Keeps the seven days from `from` at a site as a template. */
export async function saveTemplate(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId?: unknown; name?: unknown; from?: unknown },
  now = Date.now(),
): Promise<TemplateView> {
  const siteId = input.siteId == null || input.siteId === "" ? null : String(input.siteId);
  if (!siteId) throw new InputError("Choose the site.", "siteId");
  const site = await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst();
  if (!site) throw new InputError("That site isn't in the list any more. Choose again.", "siteId");
  const name = String(input.name ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!name) throw new InputError("Give the template a name.", "name");
  if (name.length > 60) throw new InputError("Keep the name under 60 characters.", "name");
  const taken = (await listTemplates(scope, siteId)).some((t) => t.name.toLowerCase() === name.toLowerCase());
  if (taken) throw new InputError(`There is already a template called ${name} for this site.`, "name");
  const from = dayOf(input.from, "from");
  const shifts = await weekOf(scope, siteId, from);
  if (shifts.length === 0) throw new InputError("That week has no shifts to save.", "from");
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "roster_templates",
    { id, site_id: siteId, name, kind: "week", shifts: JSON.stringify(shifts), created_at: now },
    `Roster template ${name}`,
  );
  return { id, siteId, name, shifts: shifts.length, createdAt: now };
}

/** Lays a template over the week that starts on `to` (see `placeWeek`). */
export async function useTemplate(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { to?: unknown },
  now = Date.now(),
): Promise<{ copied: number; open: number }> {
  const row = await scope.selectFrom("roster_templates").select(["site_id", "shifts"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That template was deleted. Choose another.", "id");
  return placeWeek(scope, ctx, row.site_id, dayOf(input.to, "to"), read(row.shifts), now);
}

export async function removeTemplate(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = await scope.selectFrom("roster_templates").select("name").where("id", "=", id).executeTakeFirst();
  if (!row) return;
  await deleteRow(scope, ctx, "roster_templates", id, `Roster template ${row.name}`);
}
