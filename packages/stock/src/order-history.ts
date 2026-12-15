import type { CompanyScope } from "@foodcost/db";
import { InputError } from "@foodcost/kitchen";
import { recordUsage, type UsageResult } from "./usage.ts";

/**
 * The kitchen's Order History (ADR 0029, phase 2): what front of house sold today, newest first, and which of it a guest sent back.
 * Until a till sends real orders the entries are the "sold" events people record (menu item, amount, who, when); real orders join
 * the same list later. Names and amounts only: no price, total or payment, so a kitchen screen may show it (ADR 0013).
 * "Sent back by a guest" books a throw-away of that dish with that reason, linked to the entry (`sentBackOf` on the event).
 */
export interface OrderEntry {
  id: string;
  at: number;
  menuItemId: string | null;
  name: string;
  qty: number;
  /** The person who recorded it (a login); null for a till or a screen. */
  userId: string | null;
  /** How many of it came back, and when the last one did. */
  sentBackQty: number;
  sentBackAt: number | null;
}

/** Sold entries of the last `hours` (default 12, at most 48) at one site, newest first. */
export async function orderHistory(
  scope: CompanyScope,
  opts: { siteId?: string | null; hours?: number; now?: number; limit?: number },
): Promise<OrderEntry[]> {
  const now = opts.now ?? Date.now();
  const since = now - Math.min(Math.max(opts.hours ?? 12, 1), 48) * 3_600_000;
  const base = (type: string) => {
    let q = scope
      .selectFrom("events")
      .select(["id", "user_id", "payload", "at"])
      .where("type", "=", type)
      .where("training", "=", 0)
      .where("at", ">=", since);
    if (opts.siteId) q = q.where("site_id", "=", opts.siteId);
    return q;
  };
  const sold = await base("sale.recorded")
    .orderBy("at", "desc")
    .limit(Math.min(opts.limit ?? 200, 500))
    .execute();
  if (!sold.length) return [];
  const back = new Map<string, { qty: number; at: number }>();
  for (const w of await base("stock.wasted").execute()) {
    const p = JSON.parse(w.payload) as { sentBackOf?: string; qty?: number };
    if (!p.sentBackOf) continue;
    const was = back.get(p.sentBackOf) ?? { qty: 0, at: 0 };
    back.set(p.sentBackOf, { qty: was.qty + Number(p.qty ?? 0), at: Math.max(was.at, w.at) });
  }
  const parsed = sold.map((e) => ({ e, p: JSON.parse(e.payload) as { menuItemId?: string; qty?: number } }));
  const ids = [...new Set(parsed.map((x) => x.p.menuItemId).filter((x): x is string => !!x))];
  const names = new Map(
    ids.length
      ? (await scope.selectFrom("menu_items").select(["id", "name"]).where("id", "in", ids).execute()).map((m) => [m.id, m.name])
      : [],
  );
  return parsed.map(({ e, p }) => {
    const b = back.get(e.id);
    return {
      id: e.id,
      at: e.at,
      menuItemId: p.menuItemId ?? null,
      name: (p.menuItemId && names.get(p.menuItemId)) || "A dish that is no longer on the menu",
      qty: Number(p.qty ?? 0),
      userId: e.user_id,
      sentBackQty: b?.qty ?? 0,
      sentBackAt: b?.at ?? null,
    };
  });
}

/**
 * A guest sent a dish back: throws it away with the reason "Sent back by a guest", linked to the sold entry. `qty` defaults to what
 * is left of that entry; the same `eventId` sent twice records it once. Stock comes back off like any throw-away.
 */
export async function sendBack(
  scope: CompanyScope,
  input: {
    soldEventId: string;
    qty?: number | null;
    userId: string | null;
    deviceId?: string | null;
    eventId?: string | null;
    now?: number;
    /** A screen sends its own site: an entry sold at another site is not on its list, so it is not its to send back. */
    siteId?: string | null;
  },
): Promise<UsageResult> {
  const sold = await scope
    .selectFrom("events")
    .select(["id", "site_id", "payload", "at"])
    .where("id", "=", input.soldEventId)
    .where("type", "=", "sale.recorded")
    .where("training", "=", 0)
    .executeTakeFirst();
  if (!sold || (input.siteId != null && sold.site_id !== input.siteId))
    throw new InputError("That order isn't on the list any more.", "orderId");
  const p = JSON.parse(sold.payload) as { menuItemId?: string; qty?: number; channel?: "dine_in" | "takeaway" | "delivery" };
  if (!p.menuItemId) throw new InputError("Only a dish that was sold can be sent back.", "orderId");
  // A retry of the same send changes nothing: the event id answers first.
  const done = await orderHistory(scope, { siteId: sold.site_id, hours: 48, now: input.now ?? Date.now(), limit: 500 });
  const entry = done.find((x) => x.id === sold.id);
  const left = Math.max(0, Number(p.qty ?? 0) - (entry?.sentBackQty ?? 0));
  const seen = input.eventId ? await scope.selectFrom("events").select("id").where("id", "=", input.eventId).executeTakeFirst() : null;
  // A retry of a send that was recorded answers from the record (the amount no longer matters).
  const qty = seen && input.qty == null ? 1 : input.qty == null ? left : Number(input.qty);
  if (input.qty == null && left <= 0 && !seen) throw new InputError("All of this order was sent back already.", "qty");
  if (!Number.isFinite(qty) || qty <= 0) throw new InputError("Say how many came back.", "qty");
  if (qty > left + 1e-9 && !seen)
    throw new InputError(left > 0 ? `Only ${left} of this order is left to send back.` : "All of this order was sent back already.", "qty");
  return recordUsage(scope, {
    kind: "wasted",
    menuItemId: p.menuItemId,
    qty,
    siteId: sold.site_id,
    userId: input.userId,
    deviceId: input.deviceId ?? null,
    channel: p.channel ?? null,
    eventId: input.eventId ?? null,
    sentBackOf: sold.id,
    ...(input.now ? { at: input.now } : {}),
  });
}
