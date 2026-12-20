import type { Sealer } from "@foodcost/db";
import type { Row } from "./bundle.ts";

/*
 * Guest loyalty comes back under rules of its own (ADR 0040). The ledger and the consent log are append-only and a guest may have
 * been erased, so a restore never merges and never changes what is here:
 *   - only into the business the file came from;
 *   - a guest that has a row here, even a blank, closed or erased one, is left exactly as it is (an erased guest never comes back);
 *   - a guest with no row here comes back whole: details, cards, the log of what they agreed to and every ledger line, so a balance
 *     is the same sum as before and one that was spent is not given back, because its spending is in the ledger too;
 *   - the program and the rewards come back only while this business has none.
 * Details are sealed with this server's key; a value that this server cannot open comes back empty, never as unreadable text.
 */
type Q = {
  insertInto(t: string, v: Row): { execute(): Promise<unknown> };
};
type Tables = Record<string, Row[]>;

const SEALED = ["first_name", "email", "birth_date"] as const;

export interface LoyaltyBack {
  guests: number;
  /** Guests that came back without some detail this server cannot open. */
  unreadable: number;
}

export async function restoreLoyalty(
  q: Q,
  bak: Tables,
  cur: Tables,
  same: boolean,
  sealer: Sealer | null,
  has: (table: "sites" | "menu_items", id: unknown) => unknown,
): Promise<LoyaltyBack> {
  const out: LoyaltyBack = { guests: 0, unreadable: 0 };
  if (!same) return out;
  const ids = (rows: Row[]) => new Set(rows.map((r) => String(r.id)));

  // The program and its rewards: only for a business that has set up none.
  if (cur.loyalty_programs!.length === 0) {
    for (const r of bak.loyalty_programs!) await q.insertInto("loyalty_programs", r).execute();
    const items = ids(cur.loyalty_program_items!);
    for (const r of bak.loyalty_program_items!) {
      if (items.has(String(r.id)) || !has("menu_items", r.menu_item_id)) continue;
      await q.insertInto("loyalty_program_items", r).execute();
    }
  }
  const rewards = ids(cur.loyalty_rewards!);
  for (const r of bak.loyalty_rewards!) {
    if (rewards.has(String(r.id))) continue;
    if (cur.loyalty_programs!.length > 0) continue;
    await q.insertInto("loyalty_rewards", { ...r, menu_item_id: has("menu_items", r.menu_item_id) ?? null }).execute();
    rewards.add(String(r.id));
  }

  // Guests: only those with no row here.
  const here = ids(cur.loyalty_guests!);
  const codes = new Set(cur.loyalty_cards!.map((r) => String(r.code)));
  const back = new Set<string>();
  for (const g of bak.loyalty_guests!) {
    if (here.has(String(g.id))) continue;
    const row: Row = { ...g };
    let lost = false;
    for (const col of SEALED) {
      if (row[col] == null) continue;
      try {
        sealer!.open(String(row[col]), `loyalty_guests.${col}:${g.id}`);
      } catch {
        row[col] = null;
        lost = true;
      }
    }
    if (lost) out.unreadable++;
    await q.insertInto("loyalty_guests", row).execute();
    back.add(String(g.id));
    out.guests++;
  }
  const cards = ids(cur.loyalty_cards!);
  for (const r of bak.loyalty_cards!) {
    if (!back.has(String(r.guest_id)) || cards.has(String(r.id)) || codes.has(String(r.code))) continue;
    await q.insertInto("loyalty_cards", r).execute();
  }
  const consents = ids(cur.loyalty_consents!);
  for (const r of [...bak.loyalty_consents!].sort((a, b) => Number(a.at) - Number(b.at))) {
    if (!back.has(String(r.guest_id)) || consents.has(String(r.id))) continue;
    await q.insertInto("loyalty_consents", r).execute();
  }
  const ledger = ids(cur.loyalty_ledger!);
  for (const r of [...bak.loyalty_ledger!].sort((a, b) => Number(a.at) - Number(b.at))) {
    if (!back.has(String(r.guest_id)) || ledger.has(String(r.id))) continue;
    await q
      .insertInto("loyalty_ledger", {
        ...r,
        site_id: has("sites", r.site_id) ?? null,
        reward_id: r.reward_id != null && rewards.has(String(r.reward_id)) ? r.reward_id : null,
      })
      .execute();
  }
  return out;
}
