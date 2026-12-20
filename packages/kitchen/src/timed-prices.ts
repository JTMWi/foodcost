import type { CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Timed prices of a dish, such as a happy hour (till contract 0.9.0). Here they are only the notes the next menu version is made from;
 * nothing a till sells at changes until a version carrying them is published, and that version is never changed afterwards.
 * Saving writes only what changed: a price kept as it was is not touched.
 */
export const TIMED_MAX = 20;
const CHANNELS = ["dine_in", "takeaway", "delivery"] as const;
type Channel = (typeof CHANNELS)[number];

export interface TimedPriceRow {
  id: string;
  menuItemId: string;
  dishName: string;
  label: string;
  channel: Channel;
  days: number[];
  /** "HH:MM" on the site's wall clock. */
  from: string;
  until: string;
  priceCents: number;
}
export interface TimedPriceInput {
  id?: string;
  label: string;
  channel: Channel;
  days: number[];
  from: string;
  until: string;
  priceCents: number;
}

const clock = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
/** "17:00" as minutes from midnight; "24:00" is the end of the day. Null for anything else. */
export function minuteOf(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const minute = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && minute <= 1440 ? minute : null;
}
export const daysOf = (text: string) =>
  text
    .split(",")
    .map(Number)
    .filter((d) => d >= 1 && d <= 7);

/** Every timed price of the business, by dish. */
export async function listTimedPrices(scope: CompanyScope): Promise<TimedPriceRow[]> {
  const rows = await scope
    .selectFrom("menu_timed_prices")
    .innerJoin("menu_items", "menu_items.id", "menu_timed_prices.menu_item_id")
    .select([
      "menu_timed_prices.id as id",
      "menu_timed_prices.menu_item_id as menuItemId",
      "menu_items.name as dishName",
      "menu_timed_prices.label as label",
      "menu_timed_prices.channel as channel",
      "menu_timed_prices.days as days",
      "menu_timed_prices.from_minute as from",
      "menu_timed_prices.until_minute as until",
      "menu_timed_prices.price_cents as priceCents",
    ])
    .where("menu_items.archived_at", "is", null)
    .orderBy("menu_items.name_key")
    .orderBy("menu_timed_prices.from_minute")
    .orderBy("menu_timed_prices.id")
    .execute();
  return rows.map((r) => ({
    id: r.id,
    menuItemId: r.menuItemId,
    dishName: r.dishName,
    label: r.label,
    channel: r.channel,
    days: daysOf(r.days),
    from: clock(Number(r.from)),
    until: clock(Number(r.until)),
    priceCents: Number(r.priceCents),
  }));
}

/**
 * Sets the timed prices of one dish to exactly this list. A price sent with the id of one it has is changed only if something differs;
 * one it had and is not sent again is removed; the rest are new. A dish whose price is typed at the till can have none.
 */
export async function setTimedPrices(scope: CompanyScope, menuItemId: string, raw: unknown): Promise<TimedPriceRow[]> {
  if (!Array.isArray(raw)) throw new InputError("Send the list of timed prices.", "prices");
  if (raw.length > TIMED_MAX) throw new InputError("A dish can have at most 20 timed prices.", "prices");
  const dish = await scope.selectFrom("menu_items").select(["id", "open_price"]).where("id", "=", menuItemId).executeTakeFirst();
  if (!dish) throw new InputError("That dish is not here.");
  if (dish.open_price === 1 && raw.length > 0) throw new InputError("A dish whose price is typed at the till can have no timed price.");
  const channels = new Set(
    (await scope.selectFrom("menu_item_prices").select("channel").where("menu_item_id", "=", menuItemId).execute()).map((p) => p.channel),
  );
  const clean = raw.map((r, i) => {
    const o = (r ?? {}) as Record<string, unknown>;
    const label = typeof o.label === "string" ? o.label.trim() : "";
    if (!label || label.length > 60)
      throw new InputError("Give each timed price a name, like Happy hour, of at most 60 characters.", "label");
    if (!CHANNELS.includes(o.channel as Channel)) throw new InputError("Choose dine in, takeaway or delivery.", "channel");
    const channel = o.channel as Channel;
    if (!channels.has(channel)) throw new InputError("This dish has no usual price for that kind of sale: give it one first.", "channel");
    const days = Array.isArray(o.days)
      ? [...new Set(o.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort()
      : [];
    if (days.length === 0 || (Array.isArray(o.days) && days.length !== new Set(o.days.map(Number)).size))
      throw new InputError("Choose the days the price holds.", "days");
    const from = minuteOf(o.from);
    const until = minuteOf(o.until);
    if (from === null || until === null || from >= 1440) throw new InputError("Type the times like 17:00.", "from");
    if (until <= from) throw new InputError("The price must end after it starts. For a price over midnight, make two.", "until");
    if (typeof o.priceCents !== "number" || !Number.isInteger(o.priceCents) || o.priceCents < 0)
      throw new InputError("Type the price as an amount like 3.00.", "priceCents");
    return { id: typeof o.id === "string" ? o.id : null, label, channel, days, from, until, price: o.priceCents, at: i };
  });
  for (const [i, a] of clean.entries())
    for (const b of clean.slice(i + 1))
      if (a.channel === b.channel && a.days.some((d) => b.days.includes(d)) && a.from < b.until && b.from < a.until)
        throw new InputError("Two timed prices for the same kind of sale cannot hold at the same time.", "from");
  const had = await scope.selectFrom("menu_timed_prices").selectAll().where("menu_item_id", "=", menuItemId).execute();
  for (const old of had)
    if (!clean.some((c) => c.id === old.id)) await scope.deleteFrom("menu_timed_prices").where("id", "=", old.id).execute();
  for (const c of clean) {
    const old = had.find((h) => h.id === c.id);
    const row = {
      label: c.label,
      channel: c.channel,
      days: c.days.join(","),
      from_minute: c.from,
      until_minute: c.until,
      price_cents: c.price,
    };
    if (!old) {
      await scope.insertInto("menu_timed_prices", { id: crypto.randomUUID(), menu_item_id: menuItemId, ...row }).execute();
    } else if (
      old.label !== row.label ||
      old.channel !== row.channel ||
      old.days !== row.days ||
      Number(old.from_minute) !== row.from_minute ||
      Number(old.until_minute) !== row.until_minute ||
      Number(old.price_cents) !== row.price_cents
    ) {
      await scope.updateTable("menu_timed_prices").set(row).where("id", "=", old.id).execute();
    }
  }
  return (await listTimedPrices(scope)).filter((r) => r.menuItemId === menuItemId);
}
