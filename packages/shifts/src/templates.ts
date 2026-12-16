import { createRow, deleteRow, InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { placeWeek, spanOf, type Placed } from "./shifts.ts";
import { dayOf } from "./time.ts";

/*
 * Templates: a day, a week or a month of a site's shifts kept under a name, to lay over an empty day, week or
 * month later. A template is a copy: changing what it was saved from afterwards doesn't change it. A month
 * template keeps shifts by day of the month, so the 31st is left out when it is laid over a shorter month.
 */
export const TEMPLATE_KINDS = ["day", "week", "month"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
export interface TemplateView {
  id: string;
  siteId: string;
  name: string;
  kind: TemplateKind;
  shifts: number;
  createdAt: number;
  /** What is in it: only when asked for, so a list stays small. */
  items?: Placed[];
}
const kindOf = (raw: unknown): TemplateKind => {
  if (raw == null || raw === "") return "week";
  if (!(TEMPLATE_KINDS as readonly unknown[]).includes(raw)) throw new InputError("Choose a day, a week or a month.", "kind");
  return raw as TemplateKind;
};
const daysIn = (day: string) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
function read(json: string): Placed[] {
  try {
    const list = JSON.parse(json) as Placed[];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export async function listTemplates(
  scope: CompanyScope,
  siteId?: string | null,
  opts: { kind?: unknown; items?: boolean } = {},
): Promise<TemplateView[]> {
  let q = scope.selectFrom("roster_templates").select(["id", "site_id", "name", "kind", "shifts", "created_at"]);
  if (siteId) q = q.where("site_id", "=", siteId);
  if (opts.kind != null && opts.kind !== "") q = q.where("kind", "=", kindOf(opts.kind));
  return (await q.execute())
    .map((r) => ({
      id: r.id,
      siteId: r.site_id,
      name: r.name,
      kind: kindOf(r.kind),
      shifts: read(r.shifts).length,
      createdAt: Number(r.created_at),
      ...(opts.items ? { items: read(r.shifts) } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Keeps a day, the seven days from `from`, or the month `from` is in, at a site as a template. */
export async function saveTemplate(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { siteId?: unknown; name?: unknown; from?: unknown; kind?: unknown },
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
  if (taken)
    throw new InputError(`There is already a template called ${name} for this site.`, "name", {
      key: "There is already a template called {{name}} for this site.",
      values: { name },
    });
  const kind = kindOf(input.kind);
  const given = dayOf(input.from, "from");
  const from = kind === "month" ? `${given.slice(0, 8)}01` : given;
  const shifts = await spanOf(scope, siteId, from, kind === "day" ? 1 : kind === "week" ? 7 : daysIn(from));
  if (shifts.length === 0)
    throw new InputError(`That ${kind} has no shifts to save.`, "from", { key: "That {{kind}} has no shifts to save.", values: { kind } });
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "roster_templates",
    { id, site_id: siteId, name, kind, shifts: JSON.stringify(shifts), created_at: now },
    `Roster template ${name}`,
  );
  return { id, siteId, name, kind, shifts: shifts.length, createdAt: now };
}

/** Lays a template over the day, the week that starts on `to`, or the month `to` is in (see `placeWeek`). */
export async function useTemplate(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { to?: unknown },
  now = Date.now(),
): Promise<{ copied: number; open: number }> {
  const row = await scope.selectFrom("roster_templates").select(["site_id", "kind", "shifts"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new InputError("That template was deleted. Choose another.", "id");
  const kind = kindOf(row.kind);
  const given = dayOf(input.to, "to");
  const to = kind === "month" ? `${given.slice(0, 8)}01` : given;
  const span = kind === "day" ? 1 : kind === "week" ? 7 : daysIn(to);
  // A month template laid over a shorter month leaves out the days it doesn't have.
  return placeWeek(
    scope,
    ctx,
    row.site_id,
    to,
    read(row.shifts).filter((p) => p.offset < span),
    now,
    span,
    kind,
  );
}

export async function removeTemplate(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = await scope.selectFrom("roster_templates").select("name").where("id", "=", id).executeTakeFirst();
  if (!row) return;
  await deleteRow(scope, ctx, "roster_templates", id, `Roster template ${row.name}`);
}
