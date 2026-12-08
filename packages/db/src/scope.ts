import { sql, type Insertable, type Transaction } from "kysely";
import type { Db } from "./connect.ts";
import type { CompanyTable, Database } from "./schema.ts";

/**
 * Runs `fn` in a transaction where every query is limited to one company.
 *
 * Two walls keep companies apart:
 * 1. The helpers below add `company_id = ?` to every read, update and
 *    delete, and set it on every insert.
 * 2. On PostgreSQL the transaction also sets app.company_id, which the
 *    row-level security policies check, so even a raw query cannot reach
 *    another company's rows.
 */
export async function withCompany<T>(db: Db, companyId: string, fn: (scope: CompanyScope) => Promise<T>): Promise<T> {
  if (!companyId) throw new Error("withCompany needs a company id");
  return db.kysely.transaction().execute(async (trx) => {
    if (db.kind === "postgres") await sql`select set_config('app.company_id', ${companyId}, true)`.execute(trx);
    return fn(new CompanyScope(trx, companyId, db.kind));
  });
}

// Kysely cannot type `.where` on a builder whose table is a generic union, so
// the company filter is added through this one narrow cast.
type Filterable = { where(lhs: unknown, op: "=", rhs: string): unknown };
function onlyCompany<Q>(qb: Q, table: string, companyId: string): Q {
  return (qb as Filterable).where(sql.ref(`${table}.company_id`), "=", companyId) as Q;
}

export class CompanyScope {
  readonly companyId: string;
  /** Which database: row locks (SELECT ... FOR UPDATE) exist only on PostgreSQL; SQLite runs one write at a time anyway. */
  readonly kind: "sqlite" | "postgres";
  readonly #trx: Transaction<Database>;

  constructor(trx: Transaction<Database>, companyId: string, kind: "sqlite" | "postgres" = "sqlite") {
    this.#trx = trx;
    this.companyId = companyId;
    this.kind = kind;
  }

  /**
   * Waits for any other transaction holding the same key in this company, until this transaction ends
   * (PostgreSQL advisory lock). On SQLite transactions already run one at a time, so it does nothing.
   */
  async lock(key: string): Promise<void> {
    if (this.kind === "postgres") await sql`select pg_advisory_xact_lock(hashtext(${`${this.companyId}|${key}`}))`.execute(this.#trx);
  }

  selectFrom<T extends CompanyTable>(table: T) {
    return onlyCompany(this.#trx.selectFrom(table), table, this.companyId);
  }

  insertInto<T extends CompanyTable>(table: T, values: Omit<Insertable<Database[T]>, "company_id">) {
    const row = { ...values, company_id: this.companyId } as unknown as Insertable<Database[T]>;
    return this.#trx.insertInto(table).values(row);
  }

  updateTable<T extends CompanyTable>(table: T) {
    return onlyCompany(this.#trx.updateTable(table), table, this.companyId);
  }

  deleteFrom<T extends CompanyTable>(table: T) {
    return onlyCompany(this.#trx.deleteFrom(table), table, this.companyId);
  }
}
