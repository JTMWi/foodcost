import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { queueTimeOffMail } from "./mailbox.ts";
import { queueTimeOffPush } from "./pushbox.ts";
import { shiftRows } from "./shifts.ts";
import { dayOf, daysBetween } from "./time.ts";

/*
 * Time off: a person asks for days, a planner approves or refuses. Approved days can't be planned
 * (`refuseTimeOff` in shifts.ts); days asked for are shown next to the roster until they are answered.
 */
export type TimeOffStatus = "asked" | "approved" | "refused";
export interface TimeOffView {
  id: string;
  staffId: string;
  from: string;
  to: string;
  note: string | null;
  status: TimeOffStatus;
  answer: string | null;
  decidedAt: number | null;
  createdAt: number;
}
const COLUMNS = ["id", "staff_id", "from_day", "to_day", "note", "status", "answer", "decided_at", "created_at"] as const;
interface Row {
  id: string;
  staff_id: string;
  from_day: string;
  to_day: string;
  note: string | null;
  status: TimeOffStatus;
  answer: string | null;
  decided_at: number | null;
  created_at: number;
}
const view = (r: Row): TimeOffView => ({
  id: r.id,
  staffId: r.staff_id,
  from: r.from_day,
  to: r.to_day,
  note: r.note,
  status: r.status,
  answer: r.answer,
  decidedAt: r.decided_at == null ? null : Number(r.decided_at),
  createdAt: Number(r.created_at),
});
/** The longest one request may be. */
export const MAX_TIME_OFF_DAYS = 366;

/** Requests, soonest first. `from`: only those that end on or after that day. */
export async function listTimeOff(
  scope: CompanyScope,
  opts: { staffId?: string | null; from?: string | null; to?: string | null } = {},
): Promise<TimeOffView[]> {
  let q = scope.selectFrom("time_off").select(COLUMNS);
  if (opts.staffId) q = q.where("staff_id", "=", opts.staffId);
  if (opts.from) q = q.where("to_day", ">=", opts.from);
  if (opts.to) q = q.where("from_day", "<=", opts.to);
  return ((await q.execute()) as Row[])
    .map(view)
    .sort((a, b) => a.from.localeCompare(b.from) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
async function rowOf(scope: CompanyScope, id: string): Promise<Row> {
  const row = (await scope.selectFrom("time_off").select(COLUMNS).where("id", "=", id).executeTakeFirst()) as Row | undefined;
  if (!row) throw new InputError("That request was taken back.", "id");
  return row;
}
const text = (raw: unknown, field: string, what: string) => {
  const t = String(raw ?? "").trim() || null;
  if (t && t.length > 300)
    throw new InputError(`Keep the ${what} under 300 characters.`, field, {
      key: "Keep the {{what}} under 300 characters.",
      values: { what },
    });
  return t;
};

/** A person asks for days off. `approved`: a planner writes it down as already agreed. */
export async function askTimeOff(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  input: { from?: unknown; to?: unknown; note?: unknown },
  opts: { approved?: boolean; now?: number } = {},
): Promise<TimeOffView> {
  const now = opts.now ?? Date.now();
  const person = await scope
    .selectFrom("staff")
    .select(["id", "display_name"])
    .where("id", "=", staffId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  if (!person) throw new InputError("That person isn't in the list any more. Choose again.", "staffId");
  const from = dayOf(input.from, "from");
  const to = dayOf(empty(input.to) ? input.from : input.to, "to");
  if (to < from) throw new InputError("The last day can't be before the first.", "to");
  if (daysBetween(from, to) >= MAX_TIME_OFF_DAYS) throw new InputError("Ask for at most a year at a time.", "to");
  const note = text(input.note, "note", "note");
  const clash = (await listTimeOff(scope, { staffId, from, to })).find((r) => r.status !== "refused");
  if (clash)
    throw new InputError(
      `There is already a request from ${clash.from} to ${clash.to}. Take that one back first, or choose other days.`,
      "from",
      {
        key: "There is already a request from {{from}} to {{to}}. Take that one back first, or choose other days.",
        values: { from: clash.from, to: clash.to },
      },
    );
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "time_off",
    {
      id,
      staff_id: staffId,
      from_day: from,
      to_day: to,
      note,
      status: opts.approved ? "approved" : "asked",
      answer: null,
      decided_by: opts.approved ? ctx.userId : null,
      decided_at: opts.approved ? now : null,
      created_at: now,
    },
    `Time off for ${person.display_name}, ${from} to ${to}`,
  );
  return view(await rowOf(scope, id));
}
const empty = (v: unknown) => v == null || v === "";

/**
 * A planner's answer. Approving doesn't touch the roster: `planned` says how many shifts the person still has
 * in those days, for the planner to take off or give to someone else.
 */
export async function decideTimeOff(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { approve?: unknown; answer?: unknown },
  now = Date.now(),
  productName = "Shifty",
): Promise<{ request: TimeOffView; planned: number }> {
  const row = await rowOf(scope, id);
  if (typeof input.approve !== "boolean") throw new InputError("Choose approve or refuse.", "approve");
  const answer = text(input.answer, "answer", "answer");
  await updateRow(
    scope,
    ctx,
    "time_off",
    id,
    { status: input.approve ? "approved" : "refused", answer, decided_by: ctx.userId, decided_at: now },
    `Time off, ${row.from_day} to ${row.to_day}`,
  );
  await queueTimeOffMail(
    scope,
    { id, staffId: row.staff_id, from: row.from_day, to: row.to_day, approved: input.approve, answer },
    productName,
    now,
  );
  await queueTimeOffPush(scope, { id, staffId: row.staff_id, from: row.from_day, to: row.to_day, approved: input.approve }, now);
  const planned = input.approve
    ? (await shiftRows(scope, { from: row.from_day, to: row.to_day })).filter((s) => s.staff_id === row.staff_id && !s.removed).length
    : 0;
  return { request: view(await rowOf(scope, id)), planned };
}

/** Takes a request back. With `staffId` only when it is that person's own. */
export async function withdrawTimeOff(scope: CompanyScope, ctx: ChangeContext, id: string, opts: { staffId?: string } = {}): Promise<void> {
  const row = await rowOf(scope, id);
  if (opts.staffId && row.staff_id !== opts.staffId) throw new InputError("That request was taken back.", "id");
  await deleteRow(scope, ctx, "time_off", id, `Time off, ${row.from_day} to ${row.to_day}`);
}
