import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { configFromEnv, isolationWarning, migrateToLatest, SHARED_TABLES, withCompany, type Db } from "../src/index.ts";
import { TARGETS } from "../src/testing.ts";

const now = 1_765_000_000_000;

async function addCompany(admin: Db, id: string) {
  await admin.kysely
    .insertInto("companies")
    .values({ id, name: `Company ${id}`, slug: id, country: "BE", currency: "EUR", prices_include_tax: 1 })
    .execute();
}

describe("configFromEnv", () => {
  it("uses SQLite by default", () => {
    expect(configFromEnv({})).toEqual({ kind: "sqlite", path: "data/foodcost.db" });
    expect(configFromEnv({ SQLITE_PATH: "/data/x.db" })).toEqual({ kind: "sqlite", path: "/data/x.db" });
  });
  it("uses PostgreSQL when DATABASE_URL is set", () => {
    expect(configFromEnv({ DATABASE_URL: "postgres://u:p@h/db", DATABASE_POOL_MAX: "5" })).toEqual({
      kind: "postgres", url: "postgres://u:p@h/db", maxConnections: 5,
    });
  });
  it("refuses a DATABASE_URL that is not PostgreSQL", () => {
    expect(() => configFromEnv({ DATABASE_URL: "mysql://h/db" })).toThrow(/postgres/);
  });
});

for (const target of TARGETS) {
  describe(`${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await addCompany(admin, "a");
      await addCompany(admin, "b");
      for (const c of ["a", "b"]) {
        await withCompany(db, c, (s) =>
          s.insertInto("sites", { id: `site-${c}`, name: "Main", time_zone: "Europe/Brussels", archived_at: null, created_at: now }).execute(),
        );
      }
    }, 30_000);
    afterAll(async () => close?.());

    it("running migrations again changes nothing", async () => {
      const result = await migrateToLatest(admin);
      expect(result.results).toEqual([]);
    });

    it("every table except shared ones has company_id (fitness function)", async () => {
      const tables = await admin.kysely.introspection.getTables();
      for (const t of tables) {
        if (t.name.startsWith("kysely_") || (SHARED_TABLES as readonly string[]).includes(t.name)) continue;
        expect(t.columns.map((c) => c.name), t.name).toContain("company_id");
      }
    });

    it("keeps settings apart per company", async () => {
      await withCompany(db, "a", (s) => s.insertInto("company_settings", { key: "food_cost_target", value: "28", updated_at: now }).execute());
      await withCompany(db, "b", (s) => s.insertInto("company_settings", { key: "food_cost_target", value: "32", updated_at: now }).execute());

      const a = await withCompany(db, "a", (s) => s.selectFrom("company_settings").selectAll().execute());
      expect(a.map((r) => [r.company_id, r.value])).toEqual([["a", "28"]]);

      await withCompany(db, "a", (s) => s.updateTable("company_settings").set({ value: "29" }).execute());
      await withCompany(db, "a", (s) => s.deleteFrom("sites").where("id", "=", "site-b").execute());

      const b = await withCompany(db, "b", (s) => s.selectFrom("company_settings").select("value").executeTakeFirstOrThrow());
      expect(b.value).toBe("32");
      const bSites = await withCompany(db, "b", (s) => s.selectFrom("sites").select("id").execute());
      expect(bSites).toEqual([{ id: "site-b" }]);
    });

    it("returns timestamps as numbers", async () => {
      const site = await withCompany(db, "a", (s) => s.selectFrom("sites").select("created_at").executeTakeFirstOrThrow());
      expect(site.created_at).toBe(now);
    });

    it("records events in order and refuses to change them", async () => {
      await withCompany(db, "a", async (s) => {
        for (const [i, type] of ["order.opened", "line.added", "order.fired"].entries()) {
          await s.insertInto("events", {
            id: `ev-${i}`, site_id: "site-a", device_id: "kds-1", device_seq: i, user_id: null, type, payload: "{}", at: now + i, recorded_at: now,
          }).execute();
        }
      });
      const rows = await withCompany(db, "a", (s) => s.selectFrom("events").select(["seq", "type"]).orderBy("seq").execute());
      expect(rows.map((r) => r.type)).toEqual(["order.opened", "line.added", "order.fired"]);
      expect(rows[0]!.seq).toBeLessThan(rows[2]!.seq);

      await expect(withCompany(db, "a", (s) => s.updateTable("events").set({ type: "x" }).execute())).rejects.toThrow(/append-only/);
      await expect(withCompany(db, "a", (s) => s.deleteFrom("events").execute())).rejects.toThrow(/append-only/);
    });

    it("refuses an event id that was already recorded", async () => {
      const add = () => withCompany(db, "a", (s) =>
        s.insertInto("events", { id: "dup", site_id: null, device_id: null, device_seq: null, user_id: null, type: "t", payload: "{}", at: now, recorded_at: now }).execute());
      await add();
      await expect(add()).rejects.toThrow();
    });

    if (target.name === "postgres") {
      it("connects as a role that cannot bypass row-level security", async () => {
        expect(await isolationWarning(db)).toBeNull();
        expect(await isolationWarning(admin)).toMatch(/bypass/);
      });

      it("hides every company's rows from a query with no company set", async () => {
        const { rows } = await sql<{ n: number }>`select count(*)::int as n from company_settings`.execute(db.kysely);
        expect(rows[0]!.n).toBe(0);
      });

      it("blocks a raw query that reaches for another company", async () => {
        const seen = await withCompany(db, "a", async () => {
          const { rows } = await sql<{ company_id: string }>`select company_id from sites`.execute(db.kysely);
          return rows;
        });
        // The raw query above ran outside the transaction, so it sees nothing.
        expect(seen).toEqual([]);

        await expect(
          db.kysely.transaction().execute(async (trx) => {
            await sql`select set_config('app.company_id', 'a', true)`.execute(trx);
            await sql`insert into company_settings (company_id, key, value, updated_at) values ('b', 'sneaky', 'x', 0)`.execute(trx);
          }),
        ).rejects.toThrow(/row-level security/);

        const inA = await db.kysely.transaction().execute(async (trx) => {
          await sql`select set_config('app.company_id', 'a', true)`.execute(trx);
          const { rows } = await sql<{ company_id: string }>`select distinct company_id from sites`.execute(trx);
          return rows.map((r) => r.company_id);
        });
        expect(inA).toEqual(["a"]);
      });

      it("switches row-level security on for every company table", async () => {
        const { rows } = await sql<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>`
          select c.relname, c.relrowsecurity, c.relforcerowsecurity
          from pg_class c join pg_attribute a on a.attrelid = c.oid
          where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and a.attname = 'company_id'`.execute(admin.kysely);
        const companyTables = rows.filter((r) => !(SHARED_TABLES as readonly string[]).includes(r.relname));
        expect(companyTables.length).toBeGreaterThanOrEqual(6);
        for (const r of companyTables) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);
      });
    }
  });
}
