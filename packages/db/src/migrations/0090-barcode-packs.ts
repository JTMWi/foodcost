import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * A barcode may say which pack it is on and whose it is. `pack_id` names one of the ingredient's extra pack sizes (`ingredient_packs`);
 * null is the ingredient's own pack, as every code was until now. `vendor_id` is the supplier whose label carries it, only to show.
 * A pack or a supplier that goes away leaves the code in place (the column is emptied).
 */
export const barcodePacks = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .alterTable("barcodes")
      .addColumn("pack_id", "text", (c) => c.references("ingredient_packs.id").onDelete("set null"))
      .execute();
    await db.schema
      .alterTable("barcodes")
      .addColumn("vendor_id", "text", (c) => c.references("vendors.id").onDelete("set null"))
      .execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("barcodes").dropColumn("vendor_id").execute();
    await db.schema.alterTable("barcodes").dropColumn("pack_id").execute();
  },
});
