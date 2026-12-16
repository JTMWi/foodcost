import { ConflictError, InputError, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { momentOf } from "./local.ts";
import { queueSwapRefusedMail } from "./mailbox.ts";
import { queueSwapPush } from "./pushbox.ts";
import { publishChecked } from "./findings.ts";
import { forStaff, readTold, refuseBusy, updateShift, type Told } from "./shifts.ts";

/*
 * Shift swaps (ADR 0026). A person offers a shift staff were told is theirs: to give away to anyone who can do it,
 * to a named colleague, or to swap for that colleague's shift. A colleague says yes, then a planner answers. A yes
 * from the planner moves the shifts on the working roster and publishes them, through the blocking checks, so
 * everyone is told as for any other change. Offers end when the shift starts. Nothing changes on the roster before
 * the planner's yes.
 */
export type SwapStatus = "open" | "taken" | "approved" | "refused" | "withdrawn" | "expired";
export interface SwapShift {
  id: string;
  day: string;
  startMin: number;
  endMin: number;
  hideEnd: boolean;
  siteId: string;
  positionId: string | null;
  staffId: string | null;
}
export interface SwapView {
  id: string;
  status: SwapStatus;
  fromStaffId: string;
  fromName: string;
  toStaffId: string | null;
  toName: string | null;
  takerStaffId: string | null;
  takerName: string | null;
  shift: SwapShift;
  swapShift: SwapShift | null;
  siteName: string;
  positionName: string | null;
  note: string | null;
  answer: string | null;
  createdAt: number;
}
const SWAP_NOTE_MAX = 300;
const RECENT_DAYS = 14;

interface Row {
  id: string;
  shift_id: string;
  from_staff_id: string;
  to_staff_id: string | null;
  swap_shift_id: string | null;
  taker_staff_id: string | null;
  status: SwapStatus;
  note: string | null;
  answer: string | null;
  created_at: number;
}
const COLUMNS = [
  "id",
  "shift_id",
  "from_staff_id",
  "to_staff_id",
  "swap_shift_id",
  "taker_staff_id",
  "status",
  "note",
  "answer",
  "created_at",
] as const;

interface ShiftInfo {
  id: string;
  staffId: string | null;
  told: Told | null;
  siteId: string;
  positionId: string | null;
  day: string;
  startMin: number;
  endMin: number;
  removed: boolean;
  startsAt: number;
}
async function shiftInfos(scope: CompanyScope, ids: string[]): Promise<Map<string, ShiftInfo>> {
  const out = new Map<string, ShiftInfo>();
  if (ids.length === 0) return out;
  const rows = await scope
    .selectFrom("shifts")
    .select(["id", "staff_id", "told", "site_id", "position_id", "day", "start_min", "end_min", "removed"])
    .where("id", "in", [...new Set(ids)])
    .execute();
  const sites = await scope.selectFrom("sites").select(["id", "time_zone"]).execute();
  const zone = new Map(sites.map((s) => [s.id, s.time_zone]));
  for (const r of rows)
    out.set(r.id, {
      id: r.id,
      staffId: r.staff_id,
      told: readTold(r.told),
      siteId: r.site_id,
      positionId: r.position_id,
      day: r.day,
      startMin: r.start_min,
      endMin: r.end_min,
      removed: r.removed === 1,
      startsAt: momentOf(r.day, r.start_min, zone.get(r.site_id) ?? "UTC"),
    });
  return out;
}
const canDo = async (scope: CompanyScope, staffId: string, positionId: string | null) =>
  positionId === null ||
  Boolean(
    await scope
      .selectFrom("staff_positions")
      .select("id")
      .where("staff_id", "=", staffId)
      .where("position_id", "=", positionId)
      .executeTakeFirst(),
  );
async function activeStaff(scope: CompanyScope, id: string) {
  return scope.selectFrom("staff").select(["id", "display_name"]).where("id", "=", id).where("archived_at", "is", null).executeTakeFirst();
}
const note = (raw: unknown) => {
  const t = String(raw ?? "").trim() || null;
  if (t && t.length > SWAP_NOTE_MAX)
    throw new InputError(`Keep the note under ${SWAP_NOTE_MAX} characters.`, "note", {
      key: "Keep the note under {{SWAP_NOTE_MAX}} characters.",
      values: { SWAP_NOTE_MAX },
    });
  return t;
};
const ACTIVE: SwapStatus[] = ["open", "taken"];

/** Offers whose shift has started end. Called before anything reads or changes an offer. */
export async function expireSwaps(scope: CompanyScope, now = Date.now()): Promise<number> {
  const rows = (await scope.selectFrom("shift_swaps").select(COLUMNS).where("status", "in", ACTIVE).execute()) as Row[];
  if (rows.length === 0) return 0;
  const info = await shiftInfos(
    scope,
    rows.flatMap((r) => [r.shift_id, ...(r.swap_shift_id ? [r.swap_shift_id] : [])]),
  );
  let n = 0;
  for (const r of rows) {
    const a = info.get(r.shift_id);
    const b = r.swap_shift_id ? info.get(r.swap_shift_id) : null;
    const gone = !a || a.removed || (r.swap_shift_id && (!b || b.removed));
    const started = (a && a.startsAt <= now) || (b && b.startsAt <= now);
    if (gone || started) {
      await scope.updateTable("shift_swaps").set({ status: "expired", decided_at: now }).where("id", "=", r.id).execute();
      n++;
    }
  }
  return n;
}

/** A person offers one of their told shifts. */
export async function offerShift(
  scope: CompanyScope,
  staffId: string,
  input: { shiftId?: unknown; toStaffId?: unknown; swapShiftId?: unknown; note?: unknown },
  now = Date.now(),
): Promise<{ id: string }> {
  await expireSwaps(scope, now);
  const shiftId = String(input.shiftId ?? "");
  const swapShiftId = input.swapShiftId ? String(input.swapShiftId) : null;
  let toStaffId = input.toStaffId ? String(input.toStaffId) : null;
  const infos = await shiftInfos(scope, [shiftId, ...(swapShiftId ? [swapShiftId] : [])]);
  const mine = infos.get(shiftId);
  if (!mine || mine.removed || mine.staffId !== staffId || mine.told?.staffId !== staffId)
    throw new InputError("That isn't one of your shifts that you were told about.", "shiftId");
  if (mine.startsAt <= now) throw new InputError("That shift has started. It can't be given away any more.", "shiftId");
  const busy = await scope
    .selectFrom("shift_swaps")
    .select("id")
    .where("status", "in", ACTIVE)
    .where((eb) => eb.or([eb("shift_id", "=", shiftId), eb("swap_shift_id", "=", shiftId)]))
    .executeTakeFirst();
  if (busy) throw new InputError("This shift is already offered. Take the offer back first to change it.", "shiftId");
  if (swapShiftId) {
    const other = infos.get(swapShiftId);
    if (swapShiftId === shiftId || !other || other.removed || !other.staffId || other.told?.staffId !== other.staffId)
      throw new InputError("That isn't a shift of a colleague that you can swap with.", "swapShiftId");
    if (other.staffId === staffId) throw new InputError("Choose a shift of a colleague, not your own.", "swapShiftId");
    if (other.startsAt <= now) throw new InputError("That shift has started. Choose another.", "swapShiftId");
    toStaffId = other.staffId;
    if (!(await canDo(scope, staffId, other.positionId))) throw new InputError("You can't do the position of that shift.", "swapShiftId");
    const taken = await scope
      .selectFrom("shift_swaps")
      .select("id")
      .where("status", "in", ACTIVE)
      .where((eb) => eb.or([eb("shift_id", "=", swapShiftId), eb("swap_shift_id", "=", swapShiftId)]))
      .executeTakeFirst();
    if (taken) throw new InputError("That shift is already part of another offer.", "swapShiftId");
  }
  if (toStaffId) {
    if (toStaffId === staffId) throw new InputError("Choose a colleague, not yourself.", "toStaffId");
    if (!(await activeStaff(scope, toStaffId))) throw new InputError("That colleague isn't in the list any more.", "toStaffId");
    if (!(await canDo(scope, toStaffId, mine.positionId)))
      throw new InputError("That colleague can't do the position of this shift.", "toStaffId");
  }
  const id = crypto.randomUUID();
  await scope
    .insertInto("shift_swaps", {
      id,
      shift_id: shiftId,
      from_staff_id: staffId,
      to_staff_id: toStaffId,
      swap_shift_id: swapShiftId,
      taker_staff_id: null,
      status: "open",
      note: note(input.note),
      answer: null,
      decided_by: null,
      decided_at: null,
      created_at: now,
    })
    .execute();
  // Only a colleague named in the offer hears of it; an offer to anyone who can do the shift waits in the app.
  if (toStaffId) {
    const me = await activeStaff(scope, staffId);
    await queueSwapPush(scope, { id, staffId: toStaffId, day: mine.day, news: { what: "offered", from: me?.display_name ?? "" } }, now);
  }
  return { id };
}

async function rowOf(scope: CompanyScope, id: string): Promise<Row> {
  const row = (await scope.selectFrom("shift_swaps").select(COLUMNS).where("id", "=", id).executeTakeFirst()) as Row | undefined;
  if (!row) throw new InputError("That offer was taken back.", "id");
  return row;
}

/** A colleague says yes. A give-away goes to the first yes; a named colleague is the only one who may. */
export async function takeSwap(scope: CompanyScope, id: string, staffId: string, now = Date.now()): Promise<void> {
  await expireSwaps(scope, now);
  const row = await rowOf(scope, id);
  if (row.status === "expired") throw new InputError("That offer ended: the shift has started or was changed.", "id");
  if (row.status !== "open") throw new InputError("Someone already said yes to this offer, or it was taken back.", "id");
  if (row.from_staff_id === staffId) throw new InputError("This is your own offer.", "id");
  if (row.to_staff_id && row.to_staff_id !== staffId) throw new InputError("This offer is for someone else.", "id");
  const info = await shiftInfos(scope, [row.shift_id]);
  const shift = info.get(row.shift_id)!;
  if (!row.to_staff_id && !(await canDo(scope, staffId, shift.positionId)))
    throw new InputError("This shift is for a position that isn't one of yours.", "id");
  // A give-away must fit the person's own roster now; a swap is checked when the planner answers, when both move.
  if (!row.swap_shift_id)
    await refuseBusy(scope, [{ id: shift.id, staff_id: staffId, day: shift.day, start_min: shift.startMin, end_min: shift.endMin }]);
  await scope.updateTable("shift_swaps").set({ taker_staff_id: staffId, status: "taken" }).where("id", "=", id).execute();
  const taker = await activeStaff(scope, staffId);
  await queueSwapPush(
    scope,
    { id, staffId: row.from_staff_id, day: shift.day, news: { what: "taken", by: taker?.display_name ?? "" } },
    now,
  );
}

/** The named colleague says no. */
export async function declineSwap(scope: CompanyScope, id: string, staffId: string, now = Date.now()): Promise<void> {
  const row = await rowOf(scope, id);
  if (row.status !== "open" || row.to_staff_id !== staffId) throw new InputError("There is nothing to say no to here.", "id");
  await scope
    .updateTable("shift_swaps")
    .set({ status: "refused", answer: "Your colleague said no.", decided_at: now })
    .where("id", "=", id)
    .execute();
  const shift = (await shiftInfos(scope, [row.shift_id])).get(row.shift_id);
  const me = await activeStaff(scope, staffId);
  if (shift)
    await queueSwapPush(
      scope,
      { id, staffId: row.from_staff_id, day: shift.day, news: { what: "declined", by: me?.display_name ?? "" } },
      now,
    );
}

/** The person who offered takes it back, as long as no planner has said yes. */
export async function withdrawSwap(scope: CompanyScope, id: string, staffId: string, now = Date.now()): Promise<void> {
  const row = await rowOf(scope, id);
  if (row.from_staff_id !== staffId) throw new InputError("That offer isn't yours.", "id");
  if (!ACTIVE.includes(row.status)) throw new InputError("That offer is over already.", "id");
  await scope.updateTable("shift_swaps").set({ status: "withdrawn", decided_at: now }).where("id", "=", id).execute();
}

async function views(scope: CompanyScope, rows: Row[]): Promise<SwapView[]> {
  if (rows.length === 0) return [];
  const info = await shiftInfos(
    scope,
    rows.flatMap((r) => [r.shift_id, ...(r.swap_shift_id ? [r.swap_shift_id] : [])]),
  );
  const staffIds = new Set(rows.flatMap((r) => [r.from_staff_id, r.to_staff_id, r.taker_staff_id].filter((x): x is string => x !== null)));
  const names = new Map(
    (
      await scope
        .selectFrom("staff")
        .select(["id", "display_name"])
        .where("id", "in", [...staffIds])
        .execute()
    ).map((s) => [s.id, s.display_name]),
  );
  const sites = new Map((await scope.selectFrom("sites").select(["id", "name"]).execute()).map((s) => [s.id, s.name]));
  const positions = new Map((await scope.selectFrom("positions").select(["id", "name"]).execute()).map((p) => [p.id, p.name]));
  const shiftOf = (i: ShiftInfo | undefined): SwapShift | null => {
    if (!i) return null;
    const t = i.told ? forStaff(i.told) : null;
    return {
      id: i.id,
      day: i.day,
      startMin: i.startMin,
      endMin: t?.hideEnd ? i.startMin : i.endMin,
      hideEnd: t?.hideEnd ?? false,
      siteId: i.siteId,
      positionId: i.positionId,
      staffId: i.staffId,
    };
  };
  const out: SwapView[] = [];
  for (const r of rows) {
    const shift = shiftOf(info.get(r.shift_id));
    if (!shift) continue;
    out.push({
      id: r.id,
      status: r.status,
      fromStaffId: r.from_staff_id,
      fromName: names.get(r.from_staff_id) ?? "",
      toStaffId: r.to_staff_id,
      toName: r.to_staff_id ? (names.get(r.to_staff_id) ?? null) : null,
      takerStaffId: r.taker_staff_id,
      takerName: r.taker_staff_id ? (names.get(r.taker_staff_id) ?? null) : null,
      shift,
      swapShift: r.swap_shift_id ? shiftOf(info.get(r.swap_shift_id)) : null,
      siteName: sites.get(shift.siteId) ?? "",
      positionName: shift.positionId ? (positions.get(shift.positionId) ?? null) : null,
      note: r.note,
      answer: r.answer,
      createdAt: Number(r.created_at),
    });
  }
  return out;
}

export interface MySwaps {
  /** Offers I made, newest first, with the last two weeks of finished ones. */
  mine: SwapView[];
  /** Offers waiting for my yes: made to me, or to anyone who can do the shift. */
  forMe: SwapView[];
}
export async function mySwaps(scope: CompanyScope, staffId: string, now = Date.now()): Promise<MySwaps> {
  await expireSwaps(scope, now);
  const recent = now - RECENT_DAYS * 86_400_000;
  const all = (await scope.selectFrom("shift_swaps").select(COLUMNS).execute()) as Row[];
  const mine = all.filter((r) => r.from_staff_id === staffId && (ACTIVE.includes(r.status) || Number(r.created_at) >= recent));
  const open = all.filter(
    (r) => r.status === "open" && r.from_staff_id !== staffId && (r.to_staff_id === null || r.to_staff_id === staffId),
  );
  const info = await shiftInfos(
    scope,
    open.map((r) => r.shift_id),
  );
  const eligible: Row[] = [];
  for (const r of open)
    if (r.to_staff_id === staffId || (await canDo(scope, staffId, info.get(r.shift_id)?.positionId ?? null))) eligible.push(r);
  const newest = (a: SwapView, b: SwapView) => b.createdAt - a.createdAt || a.id.localeCompare(b.id);
  return { mine: (await views(scope, mine)).sort(newest), forMe: (await views(scope, eligible)).sort(newest) };
}

/** For planners: offers a colleague said yes to (to answer), and those still waiting for a yes. */
export async function swapsToAnswer(scope: CompanyScope, now = Date.now()): Promise<{ taken: SwapView[]; open: SwapView[] }> {
  await expireSwaps(scope, now);
  const rows = (await scope.selectFrom("shift_swaps").select(COLUMNS).where("status", "in", ACTIVE).execute()) as Row[];
  const all = await views(scope, rows);
  const oldest = (a: SwapView, b: SwapView) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  return { taken: all.filter((v) => v.status === "taken").sort(oldest), open: all.filter((v) => v.status === "open").sort(oldest) };
}

/**
 * A planner answers an offer a colleague said yes to. Yes moves the shift (or both shifts) on the working roster and
 * publishes just those, so the blocking checks apply and everyone concerned is told; if a check blocks, nothing moves.
 */
export async function answerSwap(
  scope: CompanyScope,
  ctx: ChangeContext,
  id: string,
  input: { approve?: unknown; answer?: unknown },
  by: { userId: string | null; country: string; today: string; productName?: string },
  now = Date.now(),
): Promise<{ approved: boolean }> {
  await expireSwaps(scope, now);
  const row = await rowOf(scope, id);
  if (typeof input.approve !== "boolean") throw new InputError("Choose approve or refuse.", "approve");
  const answer = note(input.answer);
  if (row.status === "expired") throw new InputError("That offer ended: the shift has started or was changed.", "id");
  if (row.status !== "taken" || !row.taker_staff_id) throw new InputError("A colleague has to say yes before it can be answered.", "id");
  if (!input.approve) {
    await scope
      .updateTable("shift_swaps")
      .set({ status: "refused", answer, decided_by: by.userId, decided_at: now })
      .where("id", "=", id)
      .execute();
    await queueSwapRefusedMail(scope, { id, staffIds: [row.from_staff_id, row.taker_staff_id], answer }, by.productName ?? "Shifty", now);
    const offered = (await shiftInfos(scope, [row.shift_id])).get(row.shift_id);
    if (offered)
      for (const staffId of [row.from_staff_id, row.taker_staff_id])
        await queueSwapPush(scope, { id, staffId, day: offered.day, news: { what: "refused" } }, now);
    return { approved: false };
  }
  const ids = [row.shift_id, ...(row.swap_shift_id ? [row.swap_shift_id] : [])];
  const info = await shiftInfos(scope, ids);
  const a = info.get(row.shift_id);
  const b = row.swap_shift_id ? info.get(row.swap_shift_id) : null;
  if (!a || a.removed || a.staffId !== row.from_staff_id || (row.swap_shift_id && (!b || b.removed || b.staffId !== row.taker_staff_id)))
    throw new InputError("The roster changed since this was offered. Refuse it and let them offer it again.", "id");
  if (!(await canDo(scope, row.taker_staff_id, a.positionId)) || (b && !(await canDo(scope, row.from_staff_id, b.positionId))))
    throw new InputError("One of them can't do the position of the shift they would get.", "id");
  // Free the first shift, hand over the second, then give the first: nobody is ever on two shifts at once.
  if (b) {
    await updateShift(scope, ctx, a.id, { staffId: null });
    await updateShift(scope, ctx, b.id, { staffId: row.from_staff_id });
  }
  await updateShift(scope, ctx, a.id, { staffId: row.taker_staff_id });
  // Told through the checks. A block undoes all of it: the route runs this in one transaction.
  const bySite = new Map<string, { ids: string[]; days: string[] }>();
  for (const s of [a, b]) {
    if (!s) continue;
    const cur = bySite.get(s.siteId) ?? { ids: [], days: [] };
    cur.ids.push(s.id);
    cur.days.push(s.day);
    bySite.set(s.siteId, cur);
  }
  try {
    for (const [siteId, g] of bySite) {
      const days = g.days.sort();
      await publishChecked(
        scope,
        { siteId, from: days[0], to: days.at(-1), only: g.ids },
        { userId: by.userId, country: by.country, today: by.today, ...(by.productName ? { productName: by.productName } : {}) },
        now,
      );
    }
  } catch (e) {
    if (e instanceof ConflictError)
      throw new ConflictError(`Not approved: ${e.message}`, undefined, {
        key: "Not approved: {{message}}",
        values: { message: e.message },
      });
    throw e;
  }
  await scope
    .updateTable("shift_swaps")
    .set({ status: "approved", answer, decided_by: by.userId, decided_at: now })
    .where("id", "=", id)
    .execute();
  // Any other offer of these shifts is over.
  const others = (
    await scope.selectFrom("shift_swaps").select(["id", "shift_id", "swap_shift_id"]).where("status", "in", ACTIVE).execute()
  ).filter((o) => o.id !== id && (ids.includes(o.shift_id) || (o.swap_shift_id !== null && ids.includes(o.swap_shift_id))));
  for (const o of others)
    await scope
      .updateTable("shift_swaps")
      .set({ status: "refused", answer: "The shift went to someone else.", decided_at: now })
      .where("id", "=", o.id)
      .execute();
  return { approved: true };
}
