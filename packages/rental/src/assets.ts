import { InputError, type CompanyScope } from "@foodcost/db";

/*
 * Rental items and their rate cards (ADR 0044, phase 1). Written with plain statements, no change history, like the other optional
 * parts. Money is whole cents. A field left out of a save is left as it was. What an item is worth and what it costs to rent are
 * only given to a reader who may see prices (`withPrices`): rental staff see the list without them.
 */
export const ASSET_KINDS = ["single", "quantity"] as const;
export const RATE_PERIODS = ["hour", "day", "weekend", "week"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];
export type RatePeriod = (typeof RATE_PERIODS)[number];
export const QUANTITY_MAX = 100_000;
export const BUFFER_MAX_MINUTES = 7 * 24 * 60;
export const CENTS_MAX = 1_000_000_000;
export const ASSETS_MAX = 5000;

export interface RateInput {
  per?: unknown;
  priceCents?: unknown;
  minPeriods?: unknown;
}
export interface AssetInput {
  siteId?: unknown;
  name?: unknown;
  category?: unknown;
  kind?: unknown;
  quantity?: unknown;
  serialNumber?: unknown;
  purchaseValueCents?: unknown;
  replacementValueCents?: unknown;
  bufferMinutes?: unknown;
  note?: unknown;
  rates?: unknown;
}
export interface Rate {
  per: RatePeriod;
  priceCents: number;
  minPeriods: number;
}
export interface Asset {
  id: string;
  siteId: string;
  name: string;
  category: string | null;
  kind: AssetKind;
  quantity: number;
  serialNumber: string | null;
  bufferMinutes: number;
  note: string | null;
  archivedAt: number | null;
  /** Only for a reader who may see prices. */
  purchaseValueCents?: number | null;
  replacementValueCents?: number | null;
  rates?: Rate[];
}

type Row = {
  id: string;
  site_id: string;
  name: string;
  category: string | null;
  kind: AssetKind;
  quantity: number;
  serial_number: string | null;
  purchase_value_cents: number | null;
  replacement_value_cents: number | null;
  buffer_minutes: number;
  note: string | null;
  archived_at: number | null;
};

function text(raw: unknown, max: number, field: string, what: string): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") throw new InputError(`The ${what} must be text.`, field);
  const v = raw.trim();
  if (v.length > max) throw new InputError(`Keep the ${what} to ${max} characters or fewer.`, field);
  return v === "" ? null : v;
}
function whole(raw: unknown, min: number, max: number, field: string, what: string): number {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > max)
    throw new InputError(`The ${what} must be a whole number from ${min} to ${max}.`, field);
  return raw;
}
function cents(raw: unknown, field: string, what: string): number | null {
  if (raw === null || raw === "") return null;
  return whole(raw, 0, CENTS_MAX, field, what);
}

const toAsset = (r: Row): Asset => ({
  id: r.id,
  siteId: r.site_id,
  name: r.name,
  category: r.category,
  kind: r.kind,
  quantity: Number(r.quantity),
  serialNumber: r.serial_number,
  bufferMinutes: Number(r.buffer_minutes),
  note: r.note,
  archivedAt: r.archived_at === null ? null : Number(r.archived_at),
});

async function ratesOf(scope: CompanyScope, ids: string[]): Promise<Map<string, Rate[]>> {
  const out = new Map<string, Rate[]>();
  if (!ids.length) return out;
  const rows = await scope.selectFrom("rental_rates").selectAll().where("asset_id", "in", ids).execute();
  for (const r of rows) {
    const list = out.get(r.asset_id) ?? [];
    list.push({ per: r.per, priceCents: Number(r.price_cents), minPeriods: Number(r.min_periods) });
    out.set(r.asset_id, list);
  }
  for (const list of out.values()) list.sort((a, b) => RATE_PERIODS.indexOf(a.per) - RATE_PERIODS.indexOf(b.per));
  return out;
}

/** The items, by name. Archived ones only when asked for. */
export async function listAssets(
  scope: CompanyScope,
  opts: { siteId?: string | undefined; archived?: boolean | undefined; withPrices?: boolean | undefined } = {},
): Promise<Asset[]> {
  let q = scope.selectFrom("rental_assets").selectAll();
  if (opts.siteId) q = q.where("site_id", "=", opts.siteId);
  q = opts.archived ? q.where("archived_at", "is not", null) : q.where("archived_at", "is", null);
  const rows = (await q.orderBy("name").limit(ASSETS_MAX).execute()) as Row[];
  const rates = opts.withPrices
    ? await ratesOf(
        scope,
        rows.map((r) => r.id),
      )
    : null;
  return rows.map((r) => withMoney(toAsset(r), r, rates ? (rates.get(r.id) ?? []) : null));
}

function withMoney(a: Asset, r: Row, rates: Rate[] | null): Asset {
  if (rates === null) return a;
  return {
    ...a,
    purchaseValueCents: r.purchase_value_cents === null ? null : Number(r.purchase_value_cents),
    replacementValueCents: r.replacement_value_cents === null ? null : Number(r.replacement_value_cents),
    rates,
  };
}

export async function getAsset(scope: CompanyScope, id: string, opts: { withPrices?: boolean } = {}): Promise<Asset> {
  const r = (await scope.selectFrom("rental_assets").selectAll().where("id", "=", id).executeTakeFirst()) as Row | undefined;
  if (!r) throw new InputError("That item is gone.");
  const rates = opts.withPrices ? ((await ratesOf(scope, [id])).get(id) ?? []) : null;
  return withMoney(toAsset(r), r, rates);
}

function cleanRates(raw: unknown): Rate[] {
  if (!Array.isArray(raw)) throw new InputError("The rate card must be a list.", "rates");
  if (raw.length > RATE_PERIODS.length) throw new InputError("A rate card has one price for each of hour, day, weekend and week.", "rates");
  const seen = new Set<string>();
  return raw.map((r: RateInput, i) => {
    if (!RATE_PERIODS.includes(r?.per as RatePeriod)) throw new InputError("Choose hour, day, weekend or week.", `rates.${i}.per`);
    const per = r.per as RatePeriod;
    if (seen.has(per)) throw new InputError("Each period can have only one price.", `rates.${i}.per`);
    seen.add(per);
    return {
      per,
      priceCents: whole(r.priceCents, 0, CENTS_MAX, `rates.${i}.priceCents`, "price"),
      minPeriods: whole(r.minPeriods ?? 1, 1, 1000, `rates.${i}.minPeriods`, "shortest rental"),
    };
  });
}

/**
 * Makes an item, or changes one. `mayPrice` says whether the person may set what the item is worth and its rate card: without it
 * those fields are left as they were (a new item then has none).
 */
export async function saveAsset(
  scope: CompanyScope,
  input: AssetInput,
  opts: { mayPrice: boolean },
  id?: string,
  now = Date.now(),
): Promise<string> {
  const old = id
    ? ((await scope.selectFrom("rental_assets").selectAll().where("id", "=", id).executeTakeFirst()) as Row | undefined)
    : null;
  if (id && !old) throw new InputError("That item is gone.");
  const given = (k: keyof AssetInput) => input[k] !== undefined;

  const name = given("name") ? text(input.name, 120, "name", "name") : (old?.name ?? null);
  if (!name) throw new InputError("Give the item a name.", "name");
  const kind = given("kind") ? input.kind : (old?.kind ?? "single");
  if (!ASSET_KINDS.includes(kind as AssetKind)) throw new InputError("Choose single item or a number of the same item.", "kind");
  const quantity =
    kind === "single"
      ? 1
      : whole(given("quantity") ? input.quantity : (old?.quantity ?? 1), 1, QUANTITY_MAX, "quantity", "number of items");
  const siteId = given("siteId") ? input.siteId : old?.site_id;
  if (typeof siteId !== "string" || !siteId) throw new InputError("Choose the place the item is kept.", "siteId");
  if (!(await scope.selectFrom("sites").select("id").where("id", "=", siteId).executeTakeFirst()))
    throw new InputError("That place is gone.", "siteId");

  const row = {
    site_id: siteId,
    name,
    category: given("category") ? text(input.category, 60, "category", "category") : (old?.category ?? null),
    kind: kind as AssetKind,
    quantity,
    serial_number: given("serialNumber") ? text(input.serialNumber, 80, "serialNumber", "serial number") : (old?.serial_number ?? null),
    buffer_minutes: given("bufferMinutes")
      ? whole(input.bufferMinutes, 0, BUFFER_MAX_MINUTES, "bufferMinutes", "time kept back after a rental")
      : Number(old?.buffer_minutes ?? 0),
    note: given("note") ? text(input.note, 1000, "note", "note") : (old?.note ?? null),
    purchase_value_cents:
      opts.mayPrice && given("purchaseValueCents")
        ? cents(input.purchaseValueCents, "purchaseValueCents", "purchase value")
        : (old?.purchase_value_cents ?? null),
    replacement_value_cents:
      opts.mayPrice && given("replacementValueCents")
        ? cents(input.replacementValueCents, "replacementValueCents", "replacement value")
        : (old?.replacement_value_cents ?? null),
    updated_at: now,
  };
  // A quantity can't drop below what a block still holds out.
  if (old && quantity < Number(old.quantity)) {
    const over = await scope
      .selectFrom("rental_blocks")
      .select("id")
      .where("asset_id", "=", old.id)
      .where("qty", ">", quantity)
      .executeTakeFirst();
    if (over) throw new InputError("A block holds out more than that. Change or remove the block first.", "quantity");
  }
  const rates = opts.mayPrice && given("rates") ? cleanRates(input.rates) : null;

  const assetId = old?.id ?? crypto.randomUUID();
  if (!old) {
    const n = await scope
      .selectFrom("rental_assets")
      .select((eb) => eb.fn.countAll().as("n"))
      .executeTakeFirst();
    if (Number(n?.n ?? 0) >= ASSETS_MAX) throw new InputError(`A business can have up to ${ASSETS_MAX} items.`);
    await scope.insertInto("rental_assets", { id: assetId, created_at: now, archived_at: null, ...row }).execute();
  } else await scope.updateTable("rental_assets").set(row).where("id", "=", assetId).execute();

  if (rates) {
    // Only the prices that changed are written.
    const before = new Map(
      (await scope.selectFrom("rental_rates").selectAll().where("asset_id", "=", assetId).execute()).map((r) => [r.per, r]),
    );
    for (const r of rates) {
      const was = before.get(r.per);
      before.delete(r.per);
      if (!was)
        await scope
          .insertInto("rental_rates", {
            id: crypto.randomUUID(),
            asset_id: assetId,
            per: r.per,
            price_cents: r.priceCents,
            min_periods: r.minPeriods,
          })
          .execute();
      else if (Number(was.price_cents) !== r.priceCents || Number(was.min_periods) !== r.minPeriods)
        await scope
          .updateTable("rental_rates")
          .set({ price_cents: r.priceCents, min_periods: r.minPeriods })
          .where("id", "=", was.id)
          .execute();
    }
    const gone = [...before.values()].map((r) => r.id);
    if (gone.length) await scope.deleteFrom("rental_rates").where("id", "in", gone).execute();
  }
  return assetId;
}

/** An archived item is out of the lists and never offered, and keeps its history. */
export async function setArchived(scope: CompanyScope, id: string, archived: boolean, now = Date.now()): Promise<void> {
  const r = await scope.selectFrom("rental_assets").select("id").where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That item is gone.");
  await scope
    .updateTable("rental_assets")
    .set({ archived_at: archived ? now : null, updated_at: now })
    .where("id", "=", id)
    .execute();
}

/** Deletes an item nothing refers to. One with blocks is archived instead, so nothing that happened is lost. */
export async function deleteAsset(scope: CompanyScope, id: string): Promise<void> {
  const has = await scope.selectFrom("rental_blocks").select("id").where("asset_id", "=", id).executeTakeFirst();
  if (has) throw new InputError("This item has blocks on its calendar, so it can't be deleted. Archive it instead.");
  await scope.deleteFrom("rental_assets").where("id", "=", id).execute();
}

/** Counts for the home screen. */
export async function assetCount(scope: CompanyScope): Promise<number> {
  const n = await scope
    .selectFrom("rental_assets")
    .select((eb) => eb.fn.countAll().as("n"))
    .where("archived_at", "is", null)
    .executeTakeFirst();
  return Number(n?.n ?? 0);
}
