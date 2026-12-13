import { createRow, deleteRow, InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { refuseBusy, type ShiftRow } from "./shifts.ts";

/*
 * Absences (ADR 0024): a manager marks a shift a person did not work as cancelled by the person, a no-show,
 * sick or other. The mark keeps the person, site, day and start, so it outlives the shift. A sick day keeps the
 * date and the kind only: no reason, no certificate. The roster itself is not changed: the manager takes the
 * shift off or gives it to someone else in the usual way.
 */
export const ABSENCE_KINDS = ["cancelled", "no_show", "sick", "other"] as const;
export type AbsenceKind = (typeof ABSENCE_KINDS)[number];
export interface AbsenceView {
  id: string;
  staffId: string;
  siteId: string;
  shiftId: string | null;
  day: string;
  startMin: number;
  kind: AbsenceKind;
  note: string | null;
  createdAt: number;
}
const COLUMNS = ["id", "staff_id", "site_id", "shift_id", "day", "start_min", "kind", "note", "created_at"] as const;
interface Row {
  id: string;
  staff_id: string;
  site_id: string;
  shift_id: string | null;
  day: string;
  start_min: number;
  kind: AbsenceKind;
  note: string | null;
  created_at: number | string;
}
const view = (r: Row): AbsenceView => ({
  id: r.id,
  staffId: r.staff_id,
  siteId: r.site_id,
  shiftId: r.shift_id,
  day: r.day,
  startMin: r.start_min,
  kind: r.kind,
  note: r.note,
  createdAt: Number(r.created_at),
});

export async function listAbsences(
  scope: CompanyScope,
  opts: { from: string; to: string; staffId?: string | null },
): Promise<AbsenceView[]> {
  let q = scope.selectFrom("shift_absences").select(COLUMNS).where("day", ">=", opts.from).where("day", "<=", opts.to);
  if (opts.staffId) q = q.where("staff_id", "=", opts.staffId);
  return ((await q.execute()) as Row[])
    .map(view)
    .sort((a, b) => a.day.localeCompare(b.day) || a.startMin - b.startMin || a.id.localeCompare(b.id));
}

export async function markAbsence(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { shiftId?: unknown; kind?: unknown; note?: unknown },
  opts: { today: string; now?: number },
): Promise<AbsenceView> {
  const kind = input.kind;
  if (!(ABSENCE_KINDS as readonly unknown[]).includes(kind))
    throw new InputError("Choose what happened: cancelled, no-show, sick or other.", "kind");
  const shift = (await scope
    .selectFrom("shifts")
    .select(["id", "site_id", "staff_id", "day", "start_min", "end_min", "removed"])
    .where("id", "=", String(input.shiftId ?? ""))
    .executeTakeFirst()) as Pick<ShiftRow, "id" | "site_id" | "staff_id" | "day" | "start_min" | "end_min" | "removed"> | undefined;
  if (!shift || shift.removed) throw new InputError("That shift isn't on the roster any more.", "shiftId");
  if (!shift.staff_id) throw new InputError("Nobody has this shift, so nobody can be away from it.", "shiftId");
  if ((kind === "no_show" || kind === "sick") && shift.day > opts.today)
    throw new InputError("That day hasn't come yet. Use cancelled or other for a shift ahead.", "kind");
  let note = String(input.note ?? "").trim() || null;
  if (kind === "sick" && note) throw new InputError("Don't write a reason for a sick day: only the date is kept.", "note");
  if (note && note.length > 300) throw new InputError("Keep the note under 300 characters.", "note");
  if (kind === "sick") note = null;
  const dup = await scope
    .selectFrom("shift_absences")
    .select("id")
    .where("staff_id", "=", shift.staff_id)
    .where("day", "=", shift.day)
    .where("start_min", "=", shift.start_min)
    .executeTakeFirst();
  if (dup) throw new InputError("That shift is already marked. Take the mark off first to change it.", "shiftId");
  const person = await scope.selectFrom("staff").select("display_name").where("id", "=", shift.staff_id).executeTakeFirst();
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "shift_absences",
    {
      id,
      staff_id: shift.staff_id,
      site_id: shift.site_id,
      shift_id: shift.id,
      day: shift.day,
      start_min: shift.start_min,
      kind: kind as AbsenceKind,
      note,
      marked_by: ctx.userId,
      created_at: opts.now ?? Date.now(),
    },
    `Away: ${person?.display_name ?? "a person"}, ${shift.day}`,
  );
  return view((await scope.selectFrom("shift_absences").select(COLUMNS).where("id", "=", id).executeTakeFirstOrThrow()) as Row);
}

export async function unmarkAbsence(scope: CompanyScope, ctx: ChangeContext, id: string): Promise<void> {
  const row = (await scope.selectFrom("shift_absences").select(COLUMNS).where("id", "=", id).executeTakeFirst()) as Row | undefined;
  if (!row) throw new InputError("That mark was already taken off.", "id");
  await deleteRow(scope, ctx, "shift_absences", id, `Away mark, ${row.day}`);
}

export interface Candidate {
  staffId: string;
  name: string;
}
/**
 * Who could take a shift instead: people who do the position (when it names one), are not archived, are not the
 * person who is away, and are free at that time (no other shift, no approved time off). Planners still choose.
 */
export async function candidatesFor(scope: CompanyScope, shiftId: string): Promise<Candidate[]> {
  const shift = (await scope
    .selectFrom("shifts")
    .select(["id", "site_id", "position_id", "staff_id", "day", "start_min", "end_min", "removed"])
    .where("id", "=", shiftId)
    .executeTakeFirst()) as
    Pick<ShiftRow, "id" | "site_id" | "position_id" | "staff_id" | "day" | "start_min" | "end_min" | "removed"> | undefined;
  if (!shift || shift.removed) throw new InputError("That shift isn't on the roster any more.", "shiftId");
  let people = await scope.selectFrom("staff").select(["id", "display_name"]).where("archived_at", "is", null).execute();
  if (shift.position_id) {
    const can = new Set(
      (await scope.selectFrom("staff_positions").select("staff_id").where("position_id", "=", shift.position_id).execute()).map(
        (r) => r.staff_id,
      ),
    );
    people = people.filter((p) => can.has(p.id));
  }
  const out: Candidate[] = [];
  for (const p of people) {
    if (p.id === shift.staff_id) continue;
    try {
      await refuseBusy(scope, [{ staff_id: p.id, day: shift.day, start_min: shift.start_min, end_min: shift.end_min }]);
    } catch (e) {
      if (e instanceof InputError) continue;
      throw e;
    }
    out.push({ staffId: p.id, name: p.display_name });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.staffId.localeCompare(b.staffId));
}
