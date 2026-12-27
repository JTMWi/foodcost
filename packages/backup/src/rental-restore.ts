import type { Sealer } from "@foodcost/db";
import { sniffImage } from "@foodcost/kitchen";
import type { Bundle, Row } from "./bundle.ts";

/*
 * Rental comes back under rules of its own (ADR 0044). Bookings and damage are records of what happened, so a restore never merges
 * and never changes what is here:
 *   - only into the business the file came from;
 *   - only rows that are gone (by id); a row that is here is left exactly as it is;
 *   - a row comes back only when what it hangs on is here: an item needs its site, a booking its customer and site, a line its booking
 *     and item. A booking whose number is taken here is left out, so numbers stay gapless and unique;
 *   - customers' details are sealed with this server's key; a value this server cannot open comes back empty, never as unreadable text;
 *   - a photo's type is read from its bytes again, and only png, jpeg and webp under 5 MB come back, at most 80 per booking.
 * Nothing is booked in the books and no stock moves; a restored booking that is out or confirmed holds its items again like it did.
 */
type Q = {
  insertInto(t: string, v: Row): { execute(): Promise<unknown> };
};
type Tables = Record<string, Row[]>;

const SEALED = ["email", "phone", "address", "note"] as const;
const FILE_MAX = 5 * 1024 * 1024;
const FILES_PER_BOOKING = 80;
const PHOTO_TYPES = ["image/png", "image/jpeg", "image/webp"];

export interface RentalBack {
  /** Every row that came back, of any rental table. */
  rows: number;
  bookings: number;
  /** Customers that came back without some detail this server cannot open. */
  unreadable: number;
}

export async function restoreRental(
  q: Q,
  b: Bundle,
  bak: Tables,
  cur: Tables,
  same: boolean,
  sealer: Sealer | null,
  has: (table: "sites" | "ledger_sales", id: unknown) => unknown,
): Promise<RentalBack> {
  const out: RentalBack = { rows: 0, bookings: 0, unreadable: 0 };
  if (!same) return out;
  const ids = (rows: Row[]) => new Set(rows.map((r) => String(r.id)));
  const have = {
    assets: ids(cur.rental_assets!),
    blocks: ids(cur.rental_blocks!),
    customers: ids(cur.rental_customers!),
    bookings: ids(cur.rental_bookings!),
    lines: ids(cur.rental_booking_lines!),
    damage: ids(cur.rental_damage!),
  };
  const mine = <T>(rows: Row[] | undefined, seen: Set<string>, ok: (r: Row) => boolean, write: (r: Row) => Promise<T>) =>
    (async () => {
      for (const r of rows ?? []) {
        if (seen.has(String(r.id)) || !ok(r)) continue;
        await write(r);
        seen.add(String(r.id));
        out.rows++;
      }
    })();

  await mine(
    bak.rental_assets,
    have.assets,
    (r) => has("sites", r.site_id) != null,
    (r) => q.insertInto("rental_assets", r).execute(),
  );
  const rates = new Set(cur.rental_rates!.map((r) => `${r.asset_id}:${r.per}`));
  const rateIds = ids(cur.rental_rates!);
  await mine(
    bak.rental_rates,
    rateIds,
    (r) => have.assets.has(String(r.asset_id)) && !rates.has(`${r.asset_id}:${r.per}`),
    async (r) => {
      rates.add(`${r.asset_id}:${r.per}`);
      await q.insertInto("rental_rates", r).execute();
    },
  );
  await mine(
    bak.rental_blocks,
    have.blocks,
    (r) => have.assets.has(String(r.asset_id)),
    (r) => q.insertInto("rental_blocks", r).execute(),
  );
  await mine(
    bak.rental_customers,
    have.customers,
    () => true,
    async (r) => {
      const row: Row = { ...r };
      let lost = false;
      for (const col of SEALED) {
        if (row[col] == null) continue;
        try {
          sealer!.open(String(row[col]), `rental_customers.${col}:${r.id}`);
        } catch {
          row[col] = null;
          lost = true;
        }
      }
      if (lost) out.unreadable++;
      await q.insertInto("rental_customers", row).execute();
    },
  );
  const numbers = new Set(cur.rental_bookings!.map((r) => `${r.year}:${r.number}`));
  await mine(
    bak.rental_bookings,
    have.bookings,
    (r) => have.customers.has(String(r.customer_id)) && has("sites", r.site_id) != null && !numbers.has(`${r.year}:${r.number}`),
    async (r) => {
      numbers.add(`${r.year}:${r.number}`);
      await q.insertInto("rental_bookings", { ...r, sale_id: has("ledger_sales", r.sale_id) ?? null }).execute();
      out.bookings++;
    },
  );
  await mine(
    bak.rental_booking_lines,
    have.lines,
    (r) => have.bookings.has(String(r.booking_id)) && have.assets.has(String(r.asset_id)),
    (r) => q.insertInto("rental_booking_lines", r).execute(),
  );
  const checked = new Set(cur.rental_checklists!.map((r) => String(r.category ?? "")));
  await mine(
    bak.rental_checklists,
    ids(cur.rental_checklists!),
    (r) => !checked.has(String(r.category ?? "")),
    async (r) => {
      checked.add(String(r.category ?? ""));
      await q.insertInto("rental_checklists", r).execute();
    },
  );
  const inspected = new Set(cur.rental_inspections!.map((r) => `${r.line_id}:${r.phase}`));
  await mine(
    bak.rental_inspections,
    ids(cur.rental_inspections!),
    (r) => have.bookings.has(String(r.booking_id)) && have.lines.has(String(r.line_id)) && !inspected.has(`${r.line_id}:${r.phase}`),
    async (r) => {
      inspected.add(`${r.line_id}:${r.phase}`);
      await q.insertInto("rental_inspections", r).execute();
    },
  );
  await mine(
    bak.rental_damage,
    have.damage,
    (r) => have.assets.has(String(r.asset_id)),
    (r) =>
      q
        .insertInto("rental_damage", {
          ...r,
          booking_id: have.bookings.has(String(r.booking_id)) ? r.booking_id : null,
          block_id: have.blocks.has(String(r.block_id)) ? r.block_id : null,
        })
        .execute(),
  );
  const held = new Map<string, number>();
  for (const r of cur.rental_files!) held.set(String(r.booking_id), (held.get(String(r.booking_id)) ?? 0) + 1);
  await mine(
    bak.rental_files,
    ids(cur.rental_files!),
    (r) => {
      const data = b.rentalFiles.get(String(r.id));
      const mime = data ? sniffImage(data) : null;
      return (
        !!data &&
        !!mime &&
        PHOTO_TYPES.includes(mime) &&
        data.length <= FILE_MAX &&
        have.bookings.has(String(r.booking_id)) &&
        (held.get(String(r.booking_id)) ?? 0) < FILES_PER_BOOKING
      );
    },
    async (r) => {
      const data = b.rentalFiles.get(String(r.id))!;
      held.set(String(r.booking_id), (held.get(String(r.booking_id)) ?? 0) + 1);
      await q
        .insertInto("rental_files", {
          ...r,
          damage_id: have.damage.has(String(r.damage_id)) ? r.damage_id : null,
          mime: sniffImage(data),
          size: data.length,
          data,
        })
        .execute();
    },
  );
  return out;
}
