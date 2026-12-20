import { InputError, type CompanyScope } from "@foodcost/db";
import { consentOf } from "./guests.ts";
import { getProgram, monthsMs, type Program } from "./program.ts";

/*
 * Points and stamps (ADR 0039). The ledger is only ever added to, and the balance is the sum of it. Each way of changing it has a `ref`
 * that is unique, so a sale that is sent twice, or a reward asked for twice, is counted once.
 */
const DAY = 24 * 3600 * 1000;

export async function balanceOf(scope: CompanyScope, guestId: string): Promise<number> {
  const r = await scope
    .selectFrom("loyalty_ledger")
    .select((eb) => eb.fn.sum<number>("units").as("total"))
    .where("guest_id", "=", guestId)
    .executeTakeFirst();
  return Number(r?.total ?? 0);
}

async function openGuest(scope: CompanyScope, guestId: string) {
  const g = await scope.selectFrom("loyalty_guests").select(["id", "closed_at"]).where("id", "=", guestId).executeTakeFirst();
  if (!g || g.closed_at != null) throw new InputError("That card is closed.");
}

async function entry(
  scope: CompanyScope,
  row: { guestId: string; kind: "earn" | "redeem" | "expire" | "adjust" | "reverse"; units: number; ref: string | null } & {
    saleId?: string | null;
    rewardId?: string | null;
    reason?: string | null;
    staffId?: string | null;
    at: number;
  },
): Promise<boolean> {
  if (row.ref) {
    const seen = await scope.selectFrom("loyalty_ledger").select("id").where("ref", "=", row.ref).executeTakeFirst();
    if (seen) return false;
  }
  await scope
    .insertInto("loyalty_ledger", {
      id: crypto.randomUUID(),
      guest_id: row.guestId,
      kind: row.kind,
      units: row.units,
      sale_id: row.saleId ?? null,
      reward_id: row.rewardId ?? null,
      ref: row.ref,
      reason: row.reason ?? null,
      staff_id: row.staffId ?? null,
      at: row.at,
    })
    .execute();
  return true;
}

const touch = (scope: CompanyScope, guestId: string, at: number) =>
  scope.updateTable("loyalty_guests").set({ last_activity_at: at }).where("id", "=", guestId).execute();

/** How many units a sale earns under the program. Pure. */
export function unitsFor(program: Program, totalCents: number): number {
  if (!Number.isFinite(totalCents) || totalCents <= 0) return 0;
  return program.mode === "points" ? Math.floor(totalCents / program.centsPerUnit) : totalCents >= program.minSaleCents ? 1 : 0;
}

export interface Earned {
  units: number;
  balance: number;
  /** True when this sale was counted before: nothing was added. */
  duplicate: boolean;
}

/**
 * A sale closed for a guest. The total is what was paid after discounts, VAT included. Counted once per sale id. A stamp is given once a
 * day (UTC day of the sale). Refunds, training sales and sales for a guest who no longer collects points earn nothing: the caller does
 * not send them, and a closed card refuses.
 */
export async function earn(
  scope: CompanyScope,
  guestId: string,
  sale: { saleId: string; totalCents: number; staffId?: string | null; at?: number },
  program?: Program,
): Promise<Earned> {
  await scope.lock(`loyalty:${guestId}`);
  await openGuest(scope, guestId);
  if (!(await consentOf(scope, guestId, "points"))) throw new InputError("This guest has not agreed to collect points.");
  if (typeof sale.saleId !== "string" || !sale.saleId) throw new InputError("Say which sale this is.", "saleId");
  const p = program ?? (await getProgram(scope));
  const at = sale.at ?? Date.now();
  let units = unitsFor(p, sale.totalCents);
  if (units > 0 && p.mode === "stamps") {
    const from = Math.floor(at / DAY) * DAY;
    const today = await scope
      .selectFrom("loyalty_ledger")
      .select("id")
      .where("guest_id", "=", guestId)
      .where("kind", "=", "earn")
      .where("at", ">=", from)
      .where("at", "<", from + DAY)
      .executeTakeFirst();
    if (today) units = 0;
  }
  const done = await entry(scope, {
    guestId,
    kind: "earn",
    units,
    ref: `earn:${sale.saleId}`,
    saleId: sale.saleId,
    staffId: sale.staffId ?? null,
    at,
  });
  if (done && units > 0) await touch(scope, guestId, at);
  return { units: done ? units : 0, balance: await balanceOf(scope, guestId), duplicate: !done };
}

/** A refund takes back what its sale earned, once. */
export async function reverseSale(scope: CompanyScope, guestId: string, saleId: string, at = Date.now()): Promise<number> {
  await scope.lock(`loyalty:${guestId}`);
  const earned = await scope
    .selectFrom("loyalty_ledger")
    .select("units")
    .where("guest_id", "=", guestId)
    .where("ref", "=", `earn:${saleId}`)
    .executeTakeFirst();
  if (!earned || earned.units <= 0) return balanceOf(scope, guestId);
  await entry(scope, { guestId, kind: "reverse", units: -earned.units, ref: `reverse:${saleId}`, saleId, at });
  return balanceOf(scope, guestId);
}

/** A reward is asked for: its cost comes off, once per `key` (the till's event id). Refused when the balance is short. */
export async function redeem(
  scope: CompanyScope,
  guestId: string,
  rewardId: string,
  key: string,
  by: { staffId?: string | null; at?: number } = {},
  program?: Program,
): Promise<{ balance: number; duplicate: boolean }> {
  await scope.lock(`loyalty:${guestId}`);
  await openGuest(scope, guestId);
  if (!key) throw new InputError("Give the id of this request.", "key");
  const p = program ?? (await getProgram(scope));
  const reward = p.rewards.find((r) => r.id === rewardId);
  if (!reward) throw new InputError("That reward is not on the list.", "rewardId");
  const ref = `redeem:${key}`;
  const seen = await scope.selectFrom("loyalty_ledger").select("id").where("ref", "=", ref).executeTakeFirst();
  if (seen) return { balance: await balanceOf(scope, guestId), duplicate: true };
  const balance = await balanceOf(scope, guestId);
  if (balance < reward.cost) throw new InputError(`This reward costs ${reward.cost}; the guest has ${balance}.`, "rewardId");
  const at = by.at ?? Date.now();
  await entry(scope, { guestId, kind: "redeem", units: -reward.cost, ref, rewardId, staffId: by.staffId ?? null, at });
  await touch(scope, guestId, at);
  return { balance: balance - reward.cost, duplicate: false };
}

/** A hand correction, with a reason. It may not take the balance below zero. */
export async function adjust(
  scope: CompanyScope,
  guestId: string,
  units: unknown,
  reason: unknown,
  staffId: string | null,
  at = Date.now(),
): Promise<number> {
  await scope.lock(`loyalty:${guestId}`);
  await openGuest(scope, guestId);
  if (typeof units !== "number" || !Number.isInteger(units) || units === 0 || Math.abs(units) > 10_000)
    throw new InputError("Give a whole number of units, not 0 and at most 10,000 either way.", "units");
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < 3 || why.length > 200) throw new InputError("Say why, in 3 to 200 characters.", "reason");
  if (units < 0 && (await balanceOf(scope, guestId)) + units < 0) throw new InputError("That would take the balance below zero.", "units");
  await entry(scope, { guestId, kind: "adjust", units, ref: null, reason: why, staffId, at });
  if (units > 0) await touch(scope, guestId, at);
  return balanceOf(scope, guestId);
}

/** What a guest has done with their card, newest first: the units and the kind, never what was bought. */
export async function historyOf(scope: CompanyScope, guestId: string, limit = 50) {
  const rows = await scope
    .selectFrom("loyalty_ledger")
    .select(["kind", "units", "reward_id", "at"])
    .where("guest_id", "=", guestId)
    .orderBy("at", "desc")
    .limit(limit)
    .execute();
  return rows.map((r) => ({ kind: r.kind, units: r.units, rewardId: r.reward_id, at: Number(r.at) }));
}

/** Takes off the units of every guest who has done nothing for the expiry time. Counted as activity-free: expiry is not a visit. */
export async function expirePoints(scope: CompanyScope, now = Date.now(), program?: Program): Promise<number> {
  const p = program ?? (await getProgram(scope));
  const cutoff = now - monthsMs(p.pointsExpireMonths);
  const stale = await scope
    .selectFrom("loyalty_guests")
    .select(["id", "last_activity_at"])
    .where("closed_at", "is", null)
    .where("last_activity_at", "<", cutoff)
    .execute();
  let n = 0;
  for (const g of stale) {
    await scope.lock(`loyalty:${g.id}`);
    const balance = await balanceOf(scope, g.id);
    if (
      balance > 0 &&
      (await entry(scope, { guestId: g.id, kind: "expire", units: -balance, ref: `expire:${g.id}:${g.last_activity_at}`, at: now }))
    )
      n++;
  }
  return n;
}
