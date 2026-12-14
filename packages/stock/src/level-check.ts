import type { CompanyScope } from "@foodcost/db";
import { MOVES } from "./stock.ts";

/**
 * The stock figure of each place is kept twice: as a running total (`stock_levels.qty`) and as the events that
 * made it (counts and movements, append-only). This works every figure out again from the events alone and says
 * where the two disagree. It changes nothing: a figure that is off is put right by counting that item there.
 *
 * Events are followed in the order they were written (`seq`), not by their time: a count sent late already holds
 * what moved since it was made (`after`), and every write of a level happens under the item's lock, so the order of
 * writing is the order the levels changed in.
 *
 * A figure can honestly differ after a backup was put back: a restore writes levels and no events.
 */
export interface LevelDifference {
  itemId: string;
  name: string;
  unit: string;
  siteId: string;
  site: string;
  locationId: string;
  location: string;
  /** The figure the app shows; null when no figure is kept for this place. */
  stored: number | null;
  /** What the counts and movements add up to. */
  fromRecord: number;
  /** stored minus fromRecord. */
  difference: number;
  /** The item is no longer kept track of. */
  archived: boolean;
}

export interface LevelCheck {
  /** Figures looked at (an item in a place). */
  checked: number;
  /** Counts and movements read. */
  events: number;
  differences: LevelDifference[];
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
/** Amounts are kept to 4 decimals: anything smaller is rounding, not a difference. */
const SAME = 0.00011;
const PAGE = 5000;

/** What the events say every place holds: "item|location" -> amount. */
export async function levelsFromEvents(scope: CompanyScope): Promise<{ levels: Map<string, number>; events: number }> {
  const levels = new Map<string, number>();
  const types = ["stock.counted", ...Object.keys(MOVES)];
  let after = 0;
  let events = 0;
  for (;;) {
    const rows = await scope
      .selectFrom("events")
      .select(["seq", "type", "payload"])
      .where("type", "in", types)
      .where("training", "=", 0)
      .where("seq", ">", after)
      .orderBy("seq")
      .limit(PAGE)
      .execute();
    for (const r of rows) {
      events++;
      if (r.type === "stock.counted") {
        const p = JSON.parse(r.payload) as { itemId: string; locationId: string; after: number; superseded?: boolean };
        // A count that arrived after a later one of the same place is history only.
        if (!p.superseded) levels.set(`${p.itemId}|${p.locationId}`, round(p.after));
        continue;
      }
      const p = JSON.parse(r.payload) as { moves?: { itemId: string; locationId: string; qty: number; late?: boolean }[] };
      for (const m of p.moves ?? []) {
        // Use that arrived after a later count of the place never changed its figure (usage.ts).
        if (m.late) continue;
        const key = `${m.itemId}|${m.locationId}`;
        levels.set(key, round((levels.get(key) ?? 0) + MOVES[r.type]! * m.qty));
      }
    }
    if (rows.length < PAGE) break;
    after = Number(rows[rows.length - 1]!.seq);
  }
  return { levels, events };
}

export async function checkLevels(scope: CompanyScope): Promise<LevelCheck> {
  const stored = await scope.selectFrom("stock_levels").select(["stock_item_id", "location_id", "qty"]).execute();
  const { levels, events } = await levelsFromEvents(scope);
  const keys = new Set([...stored.map((l) => `${l.stock_item_id}|${l.location_id}`), ...levels.keys()]);
  const kept = new Map(stored.map((l) => [`${l.stock_item_id}|${l.location_id}`, l.qty]));
  const off: { itemId: string; locationId: string; stored: number | null; fromRecord: number }[] = [];
  for (const key of keys) {
    const have = kept.get(key);
    const fromRecord = levels.get(key) ?? 0;
    if (Math.abs((have ?? 0) - fromRecord) < SAME) continue;
    const [itemId, locationId] = key.split("|") as [string, string];
    off.push({ itemId, locationId, stored: have == null ? null : round(have), fromRecord });
  }
  if (!off.length) return { checked: keys.size, events, differences: [] };

  const items = await scope
    .selectFrom("stock_items")
    .innerJoin("ingredients", "ingredients.id", "stock_items.ingredient_id")
    .select(["stock_items.id", "stock_items.site_id", "stock_items.unit", "stock_items.archived_at", "ingredients.name"])
    .where("stock_items.id", "in", [...new Set(off.map((o) => o.itemId))])
    .execute();
  const locations = await scope
    .selectFrom("stock_locations")
    .select(["id", "name"])
    .where("id", "in", [...new Set(off.map((o) => o.locationId))])
    .execute();
  const sites = await scope.selectFrom("sites").select(["id", "name"]).execute();
  const differences = off.flatMap((o): LevelDifference[] => {
    const item = items.find((i) => i.id === o.itemId);
    // An item that was deleted for good (an undone "keep track of") has no figure to be wrong.
    if (!item) return [];
    return [
      {
        itemId: o.itemId,
        name: item.name,
        unit: item.unit,
        siteId: item.site_id,
        site: sites.find((s) => s.id === item.site_id)?.name ?? "",
        locationId: o.locationId,
        location: locations.find((l) => l.id === o.locationId)?.name ?? "",
        stored: o.stored,
        fromRecord: o.fromRecord,
        difference: round((o.stored ?? 0) - o.fromRecord),
        archived: item.archived_at != null,
      },
    ];
  });
  differences.sort((a, b) => a.site.localeCompare(b.site) || a.name.localeCompare(b.name) || a.location.localeCompare(b.location));
  return { checked: keys.size, events, differences };
}
