import { InputError, type CompanyScope } from "@foodcost/db";
import { closeGuest, consentsOf } from "./guests.ts";
import { getProgram, listRewards, type Program, type Reward } from "./program.ts";

/*
 * The ledger of points and stamps (ADR 0039). Every change is a line that is only ever added; the balance is their sum. A line holds the
 * sale's id and its day, never what was bought. A sale earns once (a resend changes nothing), a stamp is given once a day, a refund takes
 * back what the sale earned, and a hand correction needs a note and a person.
 */
export interface Balance {
  points: number;
  stamps: number;
}

/** The balance of a guest. With one balance for the business, `siteId` is ignored; with one per site, it picks the site. */
export async function balanceOf(scope: CompanyScope, guestId: string, siteId?: string | null): Promise<Balance> {
  const program = await getProgram(scope);
  let q = scope.selectFrom("loyalty_ledger").select(["points", "stamps"]).where("guest_id", "=", guestId);
  if (!program.shareSites && siteId) q = q.where("site_id", "=", siteId);
  const rows = await q.execute();
  return { points: rows.reduce((n, r) => n + r.points, 0), stamps: rows.reduce((n, r) => n + r.stamps, 0) };
}

async function liveGuest(scope: CompanyScope, guestId: string): Promise<void> {
  const guest = await scope.selectFrom("loyalty_guests").select("closed_at").where("id", "=", guestId).executeTakeFirst();
  if (!guest) throw new InputError("That guest is gone.");
  if (guest.closed_at !== null) throw new InputError("This card is closed.");
}

export interface SaleLine {
  /** The menu item, or null for a line that is not a menu item. */
  menuItemId: string | null;
  quantity: number;
  /** What the line cost after discounts, VAT included, in cents. */
  cents: number;
}
export interface Sale {
  saleId: string;
  siteId: string | null;
  /** The business day of the sale, as year-month-day. */
  day: string;
  totalCents: number;
  lines: SaleLine[];
}

/** The points a sale earns under a program. Pure. */
export function pointsFor(program: Program, sale: Pick<Sale, "lines">): number {
  const certain = new Set(program.itemIds);
  const eligible = sale.lines.filter((l) => program.itemsScope === "all" || (l.menuItemId !== null && certain.has(l.menuItemId)));
  const cents = eligible.reduce((n, l) => n + Math.max(0, l.cents), 0);
  if (program.earnBasis === "euro") return Math.floor(cents / 100) * program.pointsPerUnit;
  if (program.earnBasis === "item") return Math.floor(eligible.reduce((n, l) => n + Math.max(0, l.quantity), 0)) * program.pointsPerUnit;
  return cents > 0 ? program.pointsPerUnit : 0;
}

export interface Earned {
  points: number;
  stamps: number;
  /** True when this sale had already been credited, so nothing was added. */
  again: boolean;
}

/** Credits a sale to a card. Needs an open card whose guest agreed to points. A sale credited twice is credited once. */
export async function earnFromSale(
  scope: CompanyScope,
  input: { guestId: string; sale: Sale; staffUserId: string | null },
  now = Date.now(),
): Promise<Earned> {
  const { guestId, sale } = input;
  await liveGuest(scope, guestId);
  if (!(await consentsOf(scope, guestId)).points) throw new InputError("This guest has not agreed to collect points.");
  if (!sale.saleId) throw new InputError("A sale needs its number to be credited.", "saleId");
  const done = await scope
    .selectFrom("loyalty_ledger")
    .select(["points", "stamps"])
    .where("guest_id", "=", guestId)
    .where("sale_id", "=", sale.saleId)
    .where("kind", "in", ["earn", "stamp"])
    .execute();
  if (done.length) return { points: done.reduce((n, r) => n + r.points, 0), stamps: done.reduce((n, r) => n + r.stamps, 0), again: true };

  const program = await getProgram(scope);
  const points = pointsFor(program, sale);
  let stamps = 0;
  if (points > 0)
    await scope
      .insertInto("loyalty_ledger", {
        id: crypto.randomUUID(),
        guest_id: guestId,
        kind: "earn",
        points,
        stamps: 0,
        sale_id: sale.saleId,
        site_id: sale.siteId,
        day: null,
        reward_id: null,
        staff_user_id: input.staffUserId,
        note: null,
        at: now,
      })
      .execute();
  if (program.stampsOn && sale.totalCents >= Math.max(1, program.stampMinCents)) {
    const today = await scope
      .selectFrom("loyalty_ledger")
      .select("id")
      .where("guest_id", "=", guestId)
      .where("kind", "=", "stamp")
      .where("day", "=", sale.day)
      .executeTakeFirst();
    if (!today) {
      stamps = 1;
      await scope
        .insertInto("loyalty_ledger", {
          id: crypto.randomUUID(),
          guest_id: guestId,
          kind: "stamp",
          points: 0,
          stamps: 1,
          sale_id: sale.saleId,
          site_id: sale.siteId,
          day: sale.day,
          reward_id: null,
          staff_user_id: input.staffUserId,
          note: null,
          at: now,
        })
        .execute();
    }
  }
  if (points > 0 || stamps > 0)
    await scope.updateTable("loyalty_guests").set({ last_activity_at: now }).where("id", "=", guestId).execute();
  return { points, stamps, again: false };
}

/** A refunded sale takes back what it earned: one correcting line, once. The balance may go below zero if the guest spent it. */
export async function reverseSale(
  scope: CompanyScope,
  input: { guestId: string; saleId: string; staffUserId: string | null },
  now = Date.now(),
): Promise<Balance> {
  const lines = await scope
    .selectFrom("loyalty_ledger")
    .select(["points", "stamps", "site_id"])
    .where("guest_id", "=", input.guestId)
    .where("sale_id", "=", input.saleId)
    .where("kind", "in", ["earn", "stamp"])
    .execute();
  const points = lines.reduce((n, r) => n + r.points, 0);
  const stamps = lines.reduce((n, r) => n + r.stamps, 0);
  if (!lines.length) return { points: 0, stamps: 0 };
  const taken = await scope
    .selectFrom("loyalty_ledger")
    .select("id")
    .where("guest_id", "=", input.guestId)
    .where("sale_id", "=", input.saleId)
    .where("kind", "=", "adjust")
    .executeTakeFirst();
  if (taken) return { points: 0, stamps: 0 };
  await scope
    .insertInto("loyalty_ledger", {
      id: crypto.randomUUID(),
      guest_id: input.guestId,
      kind: "adjust",
      points: -points,
      stamps: -stamps,
      sale_id: input.saleId,
      site_id: lines[0]!.site_id,
      day: null,
      reward_id: null,
      staff_user_id: input.staffUserId,
      note: "Sale refunded",
      at: now,
    })
    .execute();
  return { points: -points, stamps: -stamps };
}

/** Takes a reward from the balance. Refused for a closed card, a reward that is off, or too little to pay for it. */
export async function redeemReward(
  scope: CompanyScope,
  input: { guestId: string; rewardId: string; siteId: string | null; staffUserId: string | null },
  now = Date.now(),
): Promise<{ reward: Reward; balance: Balance }> {
  await liveGuest(scope, input.guestId);
  const reward = (await listRewards(scope, true)).find((r) => r.id === input.rewardId);
  if (!reward) throw new InputError("That reward is not on offer.", "rewardId");
  const have = await balanceOf(scope, input.guestId, input.siteId);
  const owned = reward.unit === "stamps" ? have.stamps : have.points;
  if (owned < reward.cost) throw new InputError(`This guest has ${owned} ${reward.unit} and the reward costs ${reward.cost}.`, "rewardId");
  await scope
    .insertInto("loyalty_ledger", {
      id: crypto.randomUUID(),
      guest_id: input.guestId,
      kind: "redeem",
      points: reward.unit === "points" ? -reward.cost : 0,
      stamps: reward.unit === "stamps" ? -reward.cost : 0,
      sale_id: null,
      site_id: input.siteId,
      day: null,
      reward_id: reward.id,
      staff_user_id: input.staffUserId,
      note: reward.name,
      at: now,
    })
    .execute();
  await scope.updateTable("loyalty_guests").set({ last_activity_at: now }).where("id", "=", input.guestId).execute();
  return { reward, balance: await balanceOf(scope, input.guestId, input.siteId) };
}

/** A correction by hand: a note saying why and the person who made it are required. */
export async function adjustBalance(
  scope: CompanyScope,
  input: { guestId: string; points: number; stamps?: number; siteId: string | null; note: unknown; staffUserId: string | null },
  now = Date.now(),
): Promise<Balance> {
  await liveGuest(scope, input.guestId);
  const stamps = input.stamps ?? 0;
  if (!Number.isInteger(input.points) || !Number.isInteger(stamps) || (input.points === 0 && stamps === 0))
    throw new InputError("Type how many points or stamps to add or take off.", "points");
  if (Math.abs(input.points) > 100_000 || Math.abs(stamps) > 1000) throw new InputError("That is too many to correct by hand.", "points");
  const note = typeof input.note === "string" ? input.note.trim() : "";
  if (note.length < 3 || note.length > 200) throw new InputError("Say why in a few words, for the log.", "note");
  if (!input.staffUserId) throw new InputError("A correction is made by a person who is signed in.");
  await scope
    .insertInto("loyalty_ledger", {
      id: crypto.randomUUID(),
      guest_id: input.guestId,
      kind: "adjust",
      points: input.points,
      stamps,
      sale_id: null,
      site_id: input.siteId,
      day: null,
      reward_id: null,
      staff_user_id: input.staffUserId,
      note,
      at: now,
    })
    .execute();
  return balanceOf(scope, input.guestId, input.siteId);
}

const monthsBefore = (now: number, months: number): number => {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.getTime();
};

/**
 * The scheduled look: a guest with no visit for the program's months loses the points and the card closes, details blanked. Run it about once
 * a day for each business. The warning by email waits for the mail part of the promotions phase. Returns how many cards it closed.
 */
export async function expireIdle(scope: CompanyScope, now = Date.now()): Promise<number> {
  const program = await getProgram(scope);
  const cutoff = monthsBefore(now, program.expireMonths);
  const idle = await scope
    .selectFrom("loyalty_guests")
    .select("id")
    .where("closed_at", "is", null)
    .where("last_activity_at", "<", cutoff)
    .orderBy("id")
    .execute();
  for (const g of idle) {
    const rows = await scope.selectFrom("loyalty_ledger").select(["points", "stamps", "site_id"]).where("guest_id", "=", g.id).execute();
    const bySite = new Map<string | null, Balance>();
    for (const r of rows) {
      const b = bySite.get(r.site_id) ?? { points: 0, stamps: 0 };
      b.points += r.points;
      b.stamps += r.stamps;
      bySite.set(r.site_id, b);
    }
    for (const [siteId, b] of bySite) {
      if (b.points <= 0 && b.stamps <= 0) continue;
      await scope
        .insertInto("loyalty_ledger", {
          id: crypto.randomUUID(),
          guest_id: g.id,
          kind: "expire",
          points: -Math.max(0, b.points),
          stamps: -Math.max(0, b.stamps),
          sale_id: null,
          site_id: siteId,
          day: null,
          reward_id: null,
          staff_user_id: null,
          note: `No visit for ${program.expireMonths} months`,
          at: now,
        })
        .execute();
    }
    await closeGuest(scope, g.id, "expired", "expiry", now);
  }
  return idle.length;
}
