import { createHash } from "node:crypto";
import type { CompanyScope, SalesChannel } from "@foodcost/db";
import { grossFromNet, type Allergen } from "@foodcost/costing";
import { limitReached } from "./daily-limit.ts";
import { dishLabels } from "./labels.ts";
import { CHANNELS } from "./menu.ts";
import { labelPart, loadPriceBook } from "./pricebook.ts";

/**
 * What a menu display may show a guest (ADR 0029). Customer fields only: no cost, margin, target, supplier or component, so a
 * screen can't leak one. A test checks the keys.
 */
export interface DisplayItem {
  id: string;
  name: string;
  description: string | null;
  /** Price as the guest pays it, VAT included; null when this channel has no price. */
  priceCents: number | null;
  soldOut: boolean;
  allergens: {
    /** False while any ingredient was never checked: the screen then says "ask staff" and never "free of". */
    known: boolean;
    contains: Allergen[];
    mayContain: Allergen[];
  };
}
export interface DisplayCategory {
  name: string | null;
  items: DisplayItem[];
}
export interface DisplayMenu {
  channel: SalesChannel;
  categories: DisplayCategory[];
  /** Changes whenever anything a guest sees changes; the screen sends it back to hear "unchanged". */
  version: string;
}

/** The live menu for a menu display: not archived, not hidden, in the categories asked for (none asked: all), in that order. */
export async function menuForDisplay(
  scope: CompanyScope,
  opts: { channel: SalesChannel; categories: string[]; pricesIncludeTax: boolean; siteId?: string | null; now?: number },
): Promise<DisplayMenu> {
  const channel = CHANNELS.includes(opts.channel) ? opts.channel : "dine_in";
  const items = await scope
    .selectFrom("menu_items")
    .select(["id", "name", "category", "customer_description", "sold_out"])
    .where("archived_at", "is", null)
    .where("hidden_from_display", "=", 0)
    .orderBy("name_key")
    .execute();
  const ids = items.map((m) => m.id);
  // A dish whose daily limit is reached shows as sold out, like one marked by hand, until the next business day.
  const atLimit = await limitReached(scope, { siteId: opts.siteId, now: opts.now });
  const prices = ids.length
    ? await scope.selectFrom("menu_item_prices").selectAll().where("menu_item_id", "in", ids).where("channel", "=", channel).execute()
    : [];
  const parts = ids.length
    ? await scope.selectFrom("menu_item_components").selectAll().where("menu_item_id", "in", ids).orderBy("position").execute()
    : [];
  const book = await loadPriceBook(scope);
  const made = new Map<string | null, DisplayItem[]>();
  for (const m of items) {
    const price = prices.find((p) => p.menu_item_id === m.id);
    const labels = dishLabels(
      book,
      parts.filter((c) => c.menu_item_id === m.id).map((c) => labelPart(book, c)),
    );
    const item: DisplayItem = {
      id: m.id,
      name: m.name,
      description: m.customer_description,
      priceCents: price ? (opts.pricesIncludeTax ? price.price_cents : grossFromNet(price.price_cents, price.vat_percent)) : null,
      soldOut: m.sold_out === 1 || atLimit.has(m.id),
      allergens: {
        known: labels.allergens.notChecked.length === 0,
        contains: labels.allergens.contains,
        mayContain: labels.allergens.mayContain,
      },
    };
    made.set(m.category, [...(made.get(m.category) ?? []), item]);
  }
  const wanted = opts.categories.filter(Boolean);
  const names = wanted.length ? wanted : [...made.keys()].sort((a, b) => (a ?? "￿").localeCompare(b ?? "￿"));
  const categories = names.filter((n) => made.has(n)).map((n) => ({ name: n, items: made.get(n)! }));
  const body = { channel, categories };
  return { ...body, version: createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 16) };
}
