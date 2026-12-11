import { Migrator, type Migration, type MigrationResultSet } from "kysely/migration";
import type { Db, DbKind } from "../connect.ts";
import { foundation } from "./0001-foundation.ts";
import { peopleAndDevices } from "./0002-people-devices.ts";
import { history } from "./0003-history.ts";
import { catalogAndRecipes } from "./0004-catalog-recipes.ts";
import { menu } from "./0005-menu.ts";
import { stock } from "./0006-stock.ts";
import { images } from "./0007-images.ts";
import { barcodes } from "./0008-barcodes.ts";
import { invoices } from "./0009-invoices.ts";
import { security } from "./0010-security.ts";
import { apiTokens } from "./0011-api-tokens.ts";
import { inventory } from "./0012-inventory.ts";
import { ordering } from "./0013-ordering.ts";
import { tillReady } from "./0014-till-ready.ts";
import { lockoutPerAddress } from "./0015-lockout-per-address.ts";
import { historyPaging } from "./0016-history-paging.ts";
import { recipeYield } from "./0017-recipe-yield.ts";
import { prepStock } from "./0018-prep-stock.ts";
import { shiftsBase } from "./0019-shifts-base.ts";
import { roster } from "./0020-roster.ts";

/** Migrations in order. Names sort, so keep the number prefix. Never edit one that has shipped: add a new one. */
export function migrations(kind: DbKind): Record<string, Migration> {
  return {
    "0001-foundation": foundation(kind),
    "0002-people-devices": peopleAndDevices(kind),
    "0003-history": history(kind),
    "0004-catalog-recipes": catalogAndRecipes(kind),
    "0005-menu": menu(kind),
    "0006-stock": stock(kind),
    "0007-images": images(kind),
    "0008-barcodes": barcodes(kind),
    "0009-invoices": invoices(kind),
    "0010-security": security(kind),
    "0011-api-tokens": apiTokens(kind),
    "0012-inventory": inventory(kind),
    "0013-ordering": ordering(kind),
    "0014-till-ready": tillReady(kind),
    "0015-lockout-per-address": lockoutPerAddress(kind),
    "0016-history-paging": historyPaging(kind),
    "0017-recipe-yield": recipeYield(kind),
    "0018-prep-stock": prepStock(kind),
    "0019-shifts-base": shiftsBase(kind),
    "0020-roster": roster(kind),
  };
}

export async function migrateToLatest(db: Db): Promise<MigrationResultSet> {
  const migrator = new Migrator({
    db: db.kysely,
    provider: { getMigrations: async () => migrations(db.kind) },
  });
  const result = await migrator.migrateToLatest();
  if (result.error) throw result.error instanceof Error ? result.error : new Error(String(result.error));
  return result;
}
