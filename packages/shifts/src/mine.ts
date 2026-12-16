import { createRow, deleteRow, InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { forStaff, readTold, refuseBusy, updateShift, type ShiftRow, type Told } from "./shifts.ts";
import { toldShifts } from "./publish.ts";
import { queueRequestRefusedPush } from "./timed.ts";

/*
 * What a person sees and does for themselves (ADR 0019): their own published shifts, their colleagues' where
 * the site allows it, and open shifts they can ask for. Everything here is what staff were told, never a
 * planner's draft. A person is the staff record their login is linked to.
 */
export async function staffOfUser(scope: CompanyScope, userId: string): Promise<{ id: string; name: string } | null> {
  const row = await scope
    .selectFrom("staff")
    .select(["id", "display_name"])
    .where("user_id", "=", userId)
    .where("archived_at", "is", null)
    .executeTakeFirst();
  return row ? { id: row.id, name: row.display_name } : null;
}

export type ToldShift = Told & { id: string };
export interface MyRequest {
  id: string;
  shiftId: string;
  status: "asked" | "accepted" | "refused";
}
export interface MyRoster {
  /** My own published shifts. */
  shifts: ToldShift[];
  /** Colleagues' published shifts at the sites I work at, where the site shows them. */
  colleagues: ToldShift[];
  /** Published shifts nobody has yet, from today on. */
  open: ToldShift[];
  /** What I asked for. */
  requests: MyRequest[];
  /** Names for the ids above: nothing else about a colleague leaves the server. */
  names: { staff: Record<string, string>; positions: Record<string, string>; sites: Record<string, string> };
}

export async function myRoster(scope: CompanyScope, staffId: string, opts: { from: string; to: string; today: string }): Promise<MyRoster> {
  const all = (await toldShifts(scope, { from: opts.from, to: opts.to })).map(forStaff);
  const shifts = all.filter((t) => t.staffId === staffId);
  const sites = await scope.selectFrom("sites").select(["id", "name", "staff_see_colleagues", "archived_at"]).execute();
  // Where I work: the sites of my shifts in these days, and the site my contract names.
  const mine = new Set(shifts.map((s) => s.siteId));
  for (const c of await scope.selectFrom("employment_contracts").select("site_id").where("staff_id", "=", staffId).execute())
    if (c.site_id) mine.add(c.site_id);
  const shown = new Set(sites.filter((s) => mine.has(s.id) && s.staff_see_colleagues === 1).map((s) => s.id));
  const colleagues = all.filter((t) => t.staffId !== null && t.staffId !== staffId && shown.has(t.siteId));
  const active = new Set(sites.filter((s) => s.archived_at == null).map((s) => s.id));
  const open = all.filter((t) => t.staffId === null && t.available !== false && t.day >= opts.today && active.has(t.siteId));
  const requests = (
    await scope.selectFrom("shift_requests").select(["id", "shift_id", "status"]).where("staff_id", "=", staffId).execute()
  ).map((r) => ({
    id: r.id,
    shiftId: r.shift_id,
    status: r.status,
  }));
  const seen = [...shifts, ...colleagues, ...open];
  const staffIds = new Set(colleagues.map((c) => c.staffId!));
  const positionIds = new Set(seen.map((s) => s.positionId).filter((p): p is string => p !== null));
  const people = staffIds.size
    ? await scope
        .selectFrom("staff")
        .select(["id", "display_name"])
        .where("id", "in", [...staffIds])
        .execute()
    : [];
  const positions = positionIds.size
    ? await scope
        .selectFrom("positions")
        .select(["id", "name"])
        .where("id", "in", [...positionIds])
        .execute()
    : [];
  return {
    shifts,
    colleagues,
    open,
    requests,
    names: {
      staff: Object.fromEntries(people.map((p) => [p.id, p.display_name])),
      positions: Object.fromEntries(positions.map((p) => [p.id, p.name])),
      sites: Object.fromEntries(sites.filter((s) => seen.some((x) => x.siteId === s.id)).map((s) => [s.id, s.name])),
    },
  };
}

const SHIFT = [
  "id",
  "site_id",
  "position_id",
  "staff_id",
  "day",
  "start_min",
  "end_min",
  "break_min",
  "note",
  "series_id",
  "told",
  "removed",
  "created_at",
] as const;

/**
 * A person asks for an open shift. It must be one staff were told is open, still open on the planners' roster,
 * not in the past, for a position the person has, and at a time they are free.
 */
export async function askForShift(
  scope: CompanyScope,
  ctx: ChangeContext,
  staffId: string,
  shiftId: unknown,
  opts: { today: string; now?: number },
): Promise<MyRequest> {
  const row = (await scope
    .selectFrom("shifts")
    .select(SHIFT)
    .where("id", "=", String(shiftId ?? ""))
    .executeTakeFirst()) as ShiftRow | undefined;
  const told = row ? readTold(row.told) : null;
  if (!row || !told || told.staffId !== null || row.staff_id !== null || row.removed)
    throw new InputError("That shift is no longer open.", "shiftId");
  if (told.day < opts.today) throw new InputError("That shift is in the past.", "shiftId");
  if (!told.available) throw new InputError("That shift isn't open for requests. Ask your manager.", "shiftId");
  if (row.position_id) {
    const can = await scope
      .selectFrom("staff_positions")
      .select("id")
      .where("staff_id", "=", staffId)
      .where("position_id", "=", row.position_id)
      .executeTakeFirst();
    if (!can) {
      const position = await scope.selectFrom("positions").select("name").where("id", "=", row.position_id).executeTakeFirst();
      throw new InputError(
        `This shift is for the position ${position?.name ?? "it names"}, which isn't one of yours. Ask your manager.`,
        "shiftId",
        {
          key: "This shift is for the position {{v1}}, which isn't one of yours. Ask your manager.",
          values: { v1: position?.name ?? "it names" },
        },
      );
    }
  }
  const before = await scope
    .selectFrom("shift_requests")
    .select(["id", "status"])
    .where("shift_id", "=", row.id)
    .where("staff_id", "=", staffId)
    .executeTakeFirst();
  if (before) {
    if (before.status === "refused") throw new InputError("Your manager already answered no for this shift.", "shiftId");
    return { id: before.id, shiftId: row.id, status: before.status };
  }
  await refuseBusy(scope, [{ staff_id: staffId, day: row.day, start_min: row.start_min, end_min: row.end_min }]);
  const id = crypto.randomUUID();
  await createRow(
    scope,
    ctx,
    "shift_requests",
    { id, shift_id: row.id, staff_id: staffId, status: "asked", created_at: opts.now ?? Date.now(), decided_at: null },
    `Request for the open shift on ${row.day}`,
  );
  return { id, shiftId: row.id, status: "asked" };
}

/** Takes back a request that was not answered yet. With `staffId` only the person's own. */
export async function withdrawRequest(scope: CompanyScope, ctx: ChangeContext, id: string, opts: { staffId?: string } = {}): Promise<void> {
  const row = await scope.selectFrom("shift_requests").select(["id", "staff_id", "status"]).where("id", "=", id).executeTakeFirst();
  if (!row || (opts.staffId && row.staff_id !== opts.staffId)) throw new InputError("That request was already taken back.", "id");
  if (row.status !== "asked") throw new InputError("That request was already answered.", "id");
  await deleteRow(scope, ctx, "shift_requests", id, "Request for an open shift");
}

export interface RequestView {
  id: string;
  shiftId: string;
  staffId: string;
  status: "asked" | "accepted" | "refused";
  createdAt: number;
}
/** Requests waiting for an answer, oldest first: all of them, or those for the shifts named. */
export async function openRequests(scope: CompanyScope, shiftIds?: string[]): Promise<RequestView[]> {
  if (shiftIds && shiftIds.length === 0) return [];
  let q = scope.selectFrom("shift_requests").select(["id", "shift_id", "staff_id", "status", "created_at"]).where("status", "=", "asked");
  if (shiftIds) q = q.where("shift_id", "in", shiftIds);
  const rows = await q.execute();
  if (rows.length === 0) return [];
  // A shift a planner gave to someone or took off in the meantime has nothing left to answer.
  const still = new Set(
    (
      await scope
        .selectFrom("shifts")
        .select("id")
        .where("id", "in", [...new Set(rows.map((r) => r.shift_id))])
        .where("staff_id", "is", null)
        .where("removed", "=", 0)
        .execute()
    ).map((r) => r.id),
  );
  return rows
    .filter((r) => still.has(r.shift_id))
    .map((r) => ({ id: r.id, shiftId: r.shift_id, staffId: r.staff_id, status: r.status, createdAt: Number(r.created_at) }))
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/**
 * A planner's answer. Yes gives the shift to that person on the working roster, as a change that still has to
 * be published, and answers no to everyone else who asked for it.
 */
export async function answerRequest(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { accept?: unknown },
  now = Date.now(),
): Promise<{ accepted: boolean; shiftId: string }> {
  const row = await scope
    .selectFrom("shift_requests")
    .select(["id", "shift_id", "staff_id", "status"])
    .where("id", "=", id)
    .executeTakeFirst();
  if (!row) throw new InputError("That request was taken back.", "id");
  if (row.status !== "asked") throw new InputError("That request was already answered.", "id");
  if (typeof input.accept !== "boolean") throw new InputError("Choose yes or no.", "accept");
  if (input.accept) {
    await updateShift(scope, ctx, row.shift_id, { staffId: row.staff_id });
    const others = await scope
      .selectFrom("shift_requests")
      .select("id")
      .where("shift_id", "=", row.shift_id)
      .where("status", "=", "asked")
      .execute();
    for (const o of others)
      await updateRow(
        scope,
        ctx,
        "shift_requests",
        o.id,
        { status: o.id === id ? "accepted" : "refused", decided_at: now },
        "Request for an open shift",
      );
    for (const o of others) if (o.id !== id) await queueRequestRefusedPush(scope, o.id, ctx.userId, now);
  } else {
    await updateRow(scope, ctx, "shift_requests", id, { status: "refused", decided_at: now }, "Request for an open shift");
    await queueRequestRefusedPush(scope, id, ctx.userId, now);
  }
  return { accepted: input.accept, shiftId: row.shift_id };
}
