import type { CompanyScope } from "@foodcost/db";

/*
 * The alarm for odd loyalty activity (ADR 0040, L7). It reads the loyalty ledger and nothing else: never a sale, a dish or a staff report. It
 * only lists; it blocks nothing and sends nothing. Each rule looks at what one person did inside a window of seven days, because one busy
 * Saturday is normal and the same card credited five times by the same hand is worth a look.
 */
export interface LedgerLine {
  guestId: string;
  kind: string;
  points: number;
  staffUserId: string | null;
  note: string | null;
  at: number;
}
export const RULES = ["many_credits_one_card", "large_credit", "many_rewards", "many_corrections"] as const;
export type Rule = (typeof RULES)[number];
export interface Flag {
  rule: Rule;
  staffUserId: string;
  /** The card's number (never a name), or null for a rule that is about the person only. */
  guestId: string | null;
  count: number;
  points: number;
  from: number;
  to: number;
}
export const LIMITS = {
  windowMs: 7 * 86_400_000,
  /** Credits to one card by one person in a window. */
  manyCredits: 5,
  /** Rewards given by one person in a window. */
  manyRewards: 5,
  /** Hand corrections by one person in a window (a refund's own line is not one). */
  manyCorrections: 3,
  /** A credit is large when it is this many times the median credit, and at least `largeMin` points. */
  largeFactor: 5,
  largeMin: 100,
  /** Fewer credits than this say nothing about what is usual. */
  medianFrom: 10,
};

/** The window of `windowMs` that holds the most of the given times, as its count and its first and last time. */
function busiest(times: number[], windowMs: number): { count: number; from: number; to: number } {
  const t = [...times].sort((a, b) => a - b);
  let best = { count: 0, from: 0, to: 0 };
  let lo = 0;
  for (let hi = 0; hi < t.length; hi++) {
    while (t[hi]! - t[lo]! > windowMs) lo++;
    if (hi - lo + 1 > best.count) best = { count: hi - lo + 1, from: t[lo]!, to: t[hi]! };
  }
  return best;
}
const median = (n: number[]) => {
  const s = [...n].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const groupBy = <T>(list: T[], key: (x: T) => string) => {
  const out = new Map<string, T[]>();
  for (const x of list) out.set(key(x), [...(out.get(key(x)) ?? []), x]);
  return out;
};

/** The odd things in a list of ledger lines. Pure. Newest first. */
export function oddActivityIn(lines: LedgerLine[]): Flag[] {
  const flags: Flag[] = [];
  const byHand = lines.filter((l): l is LedgerLine & { staffUserId: string } => l.staffUserId !== null);

  const credits = byHand.filter((l) => l.kind === "earn");
  for (const [, group] of groupBy(credits, (l) => `${l.staffUserId}|${l.guestId}`)) {
    const w = busiest(
      group.map((l) => l.at),
      LIMITS.windowMs,
    );
    if (w.count >= LIMITS.manyCredits)
      flags.push({
        rule: "many_credits_one_card",
        staffUserId: group[0]!.staffUserId,
        guestId: group[0]!.guestId,
        count: w.count,
        points: group.filter((l) => l.at >= w.from && l.at <= w.to).reduce((n, l) => n + l.points, 0),
        from: w.from,
        to: w.to,
      });
  }

  if (credits.length >= LIMITS.medianFrom) {
    const limit = Math.max(LIMITS.largeMin, LIMITS.largeFactor * median(credits.map((l) => l.points)));
    for (const l of credits)
      if (l.points >= limit)
        flags.push({
          rule: "large_credit",
          staffUserId: l.staffUserId,
          guestId: l.guestId,
          count: 1,
          points: l.points,
          from: l.at,
          to: l.at,
        });
  }

  const person = (kind: string, keep: (l: LedgerLine) => boolean, rule: Rule, most: number) => {
    const mine = byHand.filter((l) => l.kind === kind && keep(l));
    for (const [, group] of groupBy(mine, (l) => l.staffUserId)) {
      const w = busiest(
        group.map((l) => l.at),
        LIMITS.windowMs,
      );
      if (w.count >= most)
        flags.push({
          rule,
          staffUserId: group[0]!.staffUserId,
          guestId: null,
          count: w.count,
          points: group.filter((l) => l.at >= w.from && l.at <= w.to).reduce((n, l) => n + l.points, 0),
          from: w.from,
          to: w.to,
        });
    }
  };
  person("redeem", () => true, "many_rewards", LIMITS.manyRewards);
  person("adjust", (l) => l.note !== "Sale refunded", "many_corrections", LIMITS.manyCorrections);

  return flags.sort((a, b) => b.to - a.to || a.rule.localeCompare(b.rule));
}

/** The odd activity of the last `days` days, from the ledger alone. */
export async function oddActivity(scope: CompanyScope, days = 30, now = Date.now()): Promise<Flag[]> {
  const days_ = Math.min(90, Math.max(7, Math.floor(days)));
  const rows = await scope
    .selectFrom("loyalty_ledger")
    .select(["guest_id", "kind", "points", "staff_user_id", "note", "at"])
    .where("at", ">=", now - days_ * 86_400_000)
    .orderBy("at")
    .execute();
  return oddActivityIn(
    rows.map((r) => ({
      guestId: r.guest_id,
      kind: r.kind,
      points: r.points,
      staffUserId: r.staff_user_id,
      note: r.note,
      at: Number(r.at),
    })),
  );
}
