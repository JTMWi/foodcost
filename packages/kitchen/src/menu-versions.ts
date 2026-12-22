import { createHash } from "node:crypto";
import type { CompanyScope } from "@foodcost/db";
import { grossFromNet, vatCode } from "@foodcost/costing";
import { codesTaken, numberGiver } from "./till-fields.ts";
import {
  CONTRACT_VERSION,
  menuVersionFaults,
  menuVersionSchema,
  problems,
  type MenuProduct,
  type MenuVersion,
  type TimedPrice,
} from "@foodcost/till-contract";
import { getCourses } from "./courses.ts";
import { InputError } from "./errors.ts";
import { dishLabels } from "./labels.ts";
import { labelPart, loadPriceBook } from "./pricebook.ts";
import { daysOf } from "./timed-prices.ts";

/**
 * Numbered menu versions (ADR 0011): the menu of one site as a till imports it, in the till contract's shape. Publishing copies
 * what the site sells now into a row of `menu_versions`; that row is never changed or deleted, and the next menu is the next
 * number. A version holds what a till sells and prints: never a cost, a margin, a supplier or a recipe.
 */

/** Why a dish is not in a version: what it still needs before a till can sell it. */
export type LeftOutReason = "menu_group" | "price" | "vat";
export interface LeftOut {
  id: string;
  name: string;
  reasons: LeftOutReason[];
}
export interface MenuVersionInfo {
  id: string;
  siteId: string;
  number: number;
  sha256: string;
  publishedAt: number;
  publishedBy: string | null;
  products: number;
}
export interface Published {
  version: MenuVersionInfo;
  /** False when the menu is the same as the site's last version: that one is returned and no new number is used. */
  isNew: boolean;
  leftOut: LeftOut[];
}

/** Everything of a version but its number and time: two versions with the same body are the same menu. */
type Body = Omit<MenuVersion, "number" | "publishedAt">;

/** The site's menu as it is now, and the dishes that can't go to a till yet. Changes nothing. */
export async function draftMenuVersion(
  scope: CompanyScope,
  siteId: string,
  opts: { country: string; currency: string; pricesIncludeTax: boolean },
): Promise<{ body: Body; leftOut: LeftOut[]; given: { id: string; code: string }[] }> {
  const site = await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst();
  if (!site) throw new InputError("Choose the site.", "siteId");
  const items = await scope
    .selectFrom("menu_items")
    .select([
      "id",
      "name",
      "category",
      "product_code",
      "menu_group_id",
      "quantity_type",
      "open_price",
      "kind",
      "customer_description",
      "course",
      "plate_minutes",
    ])
    .where("archived_at", "is", null)
    .orderBy("name_key")
    .orderBy("id")
    .execute();
  const ids = items.map((m) => m.id);
  const prices = ids.length ? await scope.selectFrom("menu_item_prices").selectAll().where("menu_item_id", "in", ids).execute() : [];
  const timed = ids.length ? await scope.selectFrom("menu_timed_prices").selectAll().where("menu_item_id", "in", ids).execute() : [];
  const parts = ids.length
    ? await scope.selectFrom("menu_item_components").selectAll().where("menu_item_id", "in", ids).orderBy("position").execute()
    : [];
  const menuGroups = await scope
    .selectFrom("menu_groups")
    .select(["id", "code", "name"])
    .where("archived_at", "is", null)
    .orderBy("position")
    .orderBy("code")
    .execute();
  const stations = await scope
    .selectFrom("stations")
    .select(["id", "name"])
    .where("site_id", "=", siteId)
    .where("archived_at", "is", null)
    .orderBy("sort_order")
    .orderBy("name")
    .execute();
  const made = await scope.selectFrom("menu_item_stations").select(["menu_item_id", "station_id"]).where("site_id", "=", siteId).execute();
  const courses = await getCourses(scope);
  const book = await loadPriceBook(scope);

  /** A dish's timed prices as the contract has them: VAT code of the usual price of that channel, gross like the usual price; none for a typed price. */
  const timedOf = (menuItemId: string, openPrice: boolean): TimedPrice[] =>
    openPrice
      ? []
      : timed
          .filter((t) => t.menu_item_id === menuItemId)
          .flatMap((t) => {
            const base = prices.find((p) => p.menu_item_id === menuItemId && p.channel === t.channel);
            const code = base ? vatCode(opts.country, base.vat_percent, base.vat_code) : null;
            if (!base || code === null) return [];
            return [
              {
                id: t.id,
                label: t.label,
                channel: t.channel,
                days: daysOf(t.days),
                fromMinute: Number(t.from_minute),
                untilMinute: Number(t.until_minute),
                priceCents: opts.pricesIncludeTax ? Number(t.price_cents) : grossFromNet(Number(t.price_cents), base.vat_percent),
                vatCode: code,
              },
            ];
          })
          .sort((a, b) => a.fromMinute - b.fromMinute || (a.id < b.id ? -1 : 1));
  const products: MenuProduct[] = [];
  const leftOut: LeftOut[] = [];
  const given: { id: string; code: string }[] = [];
  const nextCode = numberGiver(await codesTaken(scope));
  const channelOrder = ["dine_in", "takeaway", "delivery"];
  for (const m of items) {
    const reasons: LeftOutReason[] = [];
    if (!m.menu_group_id || !menuGroups.some((d) => d.id === m.menu_group_id)) reasons.push("menu_group");
    const own = prices
      .filter((p) => p.menu_item_id === m.id)
      .sort((a, b) => channelOrder.indexOf(a.channel) - channelOrder.indexOf(b.channel));
    if (!own.length) reasons.push("price");
    const priced = own.map((p) => ({
      channel: p.channel,
      priceCents: m.open_price === 1 ? 0 : opts.pricesIncludeTax ? p.price_cents : grossFromNet(p.price_cents, p.vat_percent),
      vatCode: vatCode(opts.country, p.vat_percent, p.vat_code),
    }));
    if (priced.some((p) => p.vatCode === null)) reasons.push("vat");
    if (reasons.length) {
      leftOut.push({ id: m.id, name: m.name, reasons });
      continue;
    }
    // A dish with no product code gets the next free number: shown here, and saved only when the menu is published.
    const code = m.product_code ?? nextCode();
    if (!m.product_code) given.push({ id: m.id, code });
    const labels = dishLabels(
      book,
      parts.filter((c) => c.menu_item_id === m.id).map((c) => labelPart(book, c)),
    );
    const station = made.find((x) => x.menu_item_id === m.id)?.station_id ?? null;
    products.push({
      id: m.id,
      code,
      name: m.name,
      kind: m.kind,
      menuGroupId: m.menu_group_id!,
      category: m.category,
      quantityType: m.quantity_type,
      openPrice: m.open_price === 1,
      description: m.customer_description,
      course: m.course !== null && courses.some((c) => c.id === m.course) ? m.course : null,
      stationId: station !== null && stations.some((s) => s.id === station) ? station : null,
      plateMinutes: m.plate_minutes,
      allergens: {
        known: labels.allergens.notChecked.length === 0,
        contains: labels.allergens.contains,
        mayContain: labels.allergens.mayContain,
      },
      prices: priced.map((p) => ({ channel: p.channel, priceCents: p.priceCents, vatCode: p.vatCode! })),
      ...(timedOf(m.id, m.open_price === 1).length ? { timedPrices: timedOf(m.id, m.open_price === 1) } : {}),
    });
  }
  // Only the menu groups a product names: a till has no use for the others.
  const named = new Set(products.map((p) => p.menuGroupId));
  return {
    body: {
      contract: CONTRACT_VERSION,
      siteId,
      currency: opts.currency,
      menuGroups: menuGroups.filter((d) => named.has(d.id)),
      courses,
      stations,
      products,
    },
    leftOut,
    given,
  };
}

const bodyOf = (v: MenuVersion): Body => {
  const { number: _number, publishedAt: _publishedAt, ...body } = v;
  return body;
};
const info = (r: {
  id: string;
  site_id: string;
  number: number;
  sha256: string;
  published_at: number | bigint | string;
  published_by: string | null;
  snapshot: string;
}): MenuVersionInfo => ({
  id: r.id,
  siteId: r.site_id,
  number: r.number,
  sha256: r.sha256,
  publishedAt: Number(r.published_at),
  publishedBy: r.published_by,
  products: (JSON.parse(r.snapshot) as MenuVersion).products.length,
});

/**
 * Publishes the site's menu as its next version. A menu equal to the last version makes no new one. A menu with no dish a till
 * can sell is refused, and so is one that does not fit the contract (which would be a fault of ours, found here and not on a till).
 */
export async function publishMenuVersion(
  scope: CompanyScope,
  siteId: string,
  opts: { country: string; currency: string; pricesIncludeTax: boolean; userId: string | null; now?: number },
): Promise<Published> {
  await scope.lock(`menu-version:${siteId}`);
  const { body, leftOut, given } = await draftMenuVersion(scope, siteId, opts);
  if (!body.products.length)
    throw new InputError(
      leftOut.length
        ? "No dish can go to a till yet: each needs a menu group and a price with a VAT rate a till knows."
        : "There are no dishes to publish.",
    );
  const last = await scope
    .selectFrom("menu_versions")
    .selectAll()
    .where("site_id", "=", siteId)
    .orderBy("number", "desc")
    .limit(1)
    .executeTakeFirst();
  // The same menu is the same version, also after an update of Foodcost that only raised the contract's version.
  const menuOf = (b: Body) => JSON.stringify({ ...b, contract: "" });
  if (last && menuOf(bodyOf(JSON.parse(last.snapshot) as MenuVersion)) === menuOf(body))
    return { version: info(last), isNew: false, leftOut };
  const now = opts.now ?? Date.now();
  // The numbers shown in the draft become the dishes' product codes: from now on they are theirs, and never given to another dish.
  for (const g of given) await scope.updateTable("menu_items").set({ product_code: g.code }).where("id", "=", g.id).execute();
  const version: MenuVersion = { ...body, number: (last?.number ?? 0) + 1, publishedAt: now };
  const wrong = [...problems(menuVersionSchema, version).map((p) => `${p.path} ${p.message}`), ...menuVersionFaults(version)];
  if (wrong.length)
    throw new InputError(`This menu can't be published: ${wrong.slice(0, 3).join("; ")}.`, undefined, {
      key: "This menu can't be published: {{v1}}.",
      values: { v1: wrong.slice(0, 3).join("; ") },
    });
  const snapshot = JSON.stringify(version);
  const row = {
    id: crypto.randomUUID(),
    site_id: siteId,
    number: version.number,
    snapshot,
    sha256: createHash("sha256").update(snapshot).digest("hex"),
    published_at: now,
    published_by: opts.userId,
  };
  await scope.insertInto("menu_versions", row).execute();
  return { version: info(row), isNew: true, leftOut };
}

/** A site's versions, newest first, without their content. */
export async function listMenuVersions(scope: CompanyScope, siteId: string): Promise<MenuVersionInfo[]> {
  const rows = await scope.selectFrom("menu_versions").selectAll().where("site_id", "=", siteId).orderBy("number", "desc").execute();
  return rows.map(info);
}

/** One version as it was published: the text a till receives, and its checksum. Null when there is none. */
export async function getMenuVersion(
  scope: CompanyScope,
  siteId: string,
  number: number | "latest",
): Promise<{ info: MenuVersionInfo; snapshot: string } | null> {
  let q = scope.selectFrom("menu_versions").selectAll().where("site_id", "=", siteId);
  q = number === "latest" ? q.orderBy("number", "desc").limit(1) : q.where("number", "=", number);
  const row = await q.executeTakeFirst();
  return row ? { info: info(row), snapshot: row.snapshot } : null;
}
