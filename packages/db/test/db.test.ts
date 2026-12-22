import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "kysely";
import {
  configFromEnv,
  createRow,
  deleteRow,
  HistoryConflictError,
  isolationWarning,
  listChanges,
  migrateToLatest,
  businessDate,
  sealerFromKey,
  SHARED_TABLES,
  undoChange,
  updateRow,
  withCompany,
  type ChangeContext,
  type Db,
} from "../src/index.ts";
import { TARGETS } from "../src/testing.ts";

const now = 1_765_000_000_000;

async function addCompany(admin: Db, id: string) {
  await admin.kysely
    .insertInto("companies")
    .values({
      id,
      name: `Company ${id}`,
      slug: id,
      country: "BE",
      currency: "EUR",
      prices_include_tax: 1,
      enterprise_number: null,
      employer_number: null,
    })
    .execute();
}

describe("configFromEnv", () => {
  it("uses SQLite by default", () => {
    expect(configFromEnv({})).toEqual({ kind: "sqlite", path: "data/foodcost.db" });
    expect(configFromEnv({ SQLITE_PATH: "/data/x.db" })).toEqual({ kind: "sqlite", path: "/data/x.db" });
  });
  it("uses PostgreSQL when DATABASE_URL is set", () => {
    expect(configFromEnv({ DATABASE_URL: "postgres://u:p@h/db", DATABASE_POOL_MAX: "5" })).toEqual({
      kind: "postgres",
      url: "postgres://u:p@h/db",
      maxConnections: 5,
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
          s
            .insertInto("sites", {
              id: `site-${c}`,
              name: "Main",
              time_zone: "Europe/Brussels",
              establishment_number: null,
              has_registered_till: 1,
              business_day_starts_minute: 300,
              clock_rules: null,
              archived_at: null,
              created_at: now,
            })
            .execute(),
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
        expect(
          t.columns.map((c) => c.name),
          t.name,
        ).toContain("company_id");
      }
    });

    it("keeps settings apart per company", async () => {
      await withCompany(db, "a", (s) =>
        s.insertInto("company_settings", { key: "food_cost_target", value: "28", updated_at: now }).execute(),
      );
      await withCompany(db, "b", (s) =>
        s.insertInto("company_settings", { key: "food_cost_target", value: "32", updated_at: now }).execute(),
      );

      const a = await withCompany(db, "a", (s) => s.selectFrom("company_settings").selectAll().execute());
      expect(a.map((r) => [r.company_id, r.value])).toEqual([["a", "28"]]);

      await withCompany(db, "a", (s) => s.updateTable("company_settings").set({ value: "29" }).execute());
      await withCompany(db, "a", (s) => s.deleteFrom("sites").where("id", "=", "site-b").execute());

      const b = await withCompany(db, "b", (s) => s.selectFrom("company_settings").select("value").executeTakeFirstOrThrow());
      expect(b.value).toBe("32");
      const bSites = await withCompany(db, "b", (s) => s.selectFrom("sites").select("id").execute());
      expect(bSites).toEqual([{ id: "site-b" }]);
    });

    it("keeps a dated contract and its Dimona record per company", async () => {
      await withCompany(db, "a", async (s) => {
        await s
          .insertInto("staff", {
            id: "staff-a",
            user_id: null,
            display_name: "Sam",
            legal_name: "Sam Peeters",
            email: null,
            phone: null,
            birth_date: "2005-03-01",
            nationality: "BE",
            national_number_sealed: null,
            iban_sealed: null,
            address_sealed: null,
            archived_at: null,
            created_at: now,
          })
          .execute();
        await s
          .insertInto("employment_contracts", {
            id: "ctr-a",
            staff_id: "staff-a",
            site_id: "site-a",
            joint_committee: "302",
            worker_type: "STU",
            starts_on: "2026-12-01",
            ends_on: null,
            weekly_minutes: 600,
            hourly_wage_cents: 1350,
            function_class: "1",
            written: 1,
            flexi_agreement_signed_on: null,
            created_at: now,
          })
          .execute();
        await s
          .insertInto("dimona_declarations", {
            id: "dim-a",
            contract_id: "ctr-a",
            kind: "in",
            payload: "{}",
            status: "pending",
            rsz_declaration_id: null,
            period_id: null,
            answer: null,
            created_at: now,
            sent_at: null,
            answered_at: null,
          })
          .execute();
      });
      const seenByB = await withCompany(db, "b", (s) => s.selectFrom("dimona_declarations").select("id").execute());
      expect(seenByB).toEqual([]);
      await expect(
        withCompany(db, "a", (s) =>
          s
            .updateTable("employment_contracts")
            .set({ worker_type: "XXX" as never })
            .execute(),
        ),
      ).rejects.toThrow();
      await expect(
        withCompany(db, "a", (s) => s.updateTable("employment_contracts").set({ ends_on: "2026-01-01" }).execute()),
      ).rejects.toThrow();
    });

    it("undoes a line written before the till's departments became menu groups", async () => {
      const ctx: ChangeContext = { userId: "u1", source: "app", batchId: "b-dept-undo", now };
      await withCompany(db, "a", async (s) => {
        await s.insertInto("menu_groups", { id: "g-old", code: "77", name: "Meals", archived_at: null, created_at: now }).execute();
        await s
          .insertInto("changes", {
            id: "ch-dept",
            batch_id: "b-dept",
            user_id: "u1",
            source: "app",
            entity: "departments",
            entity_id: "g-old",
            op: "update",
            label: "Department Meals",
            before: JSON.stringify({ id: "g-old", code: "77", name: "Food", archived_at: null, created_at: now }),
            after: JSON.stringify({ id: "g-old", code: "77", name: "Meals", archived_at: null, created_at: now }),
            reverts: null,
            at: now,
          })
          .execute();
      });
      await withCompany(db, "a", (s) => undoChange(s, ctx, "ch-dept"));
      expect(
        await withCompany(db, "a", (s) => s.selectFrom("menu_groups").select("name").where("id", "=", "g-old").executeTakeFirst()),
      ).toEqual({
        name: "Food",
      });
    });

    it("records edits and undoes them, refusing to overwrite newer work", async () => {
      const ctx: ChangeContext = { userId: "u1", source: "app", batchId: "b1", now };
      const station = { id: "st-1", site_id: "site-a", name: "Grill", sort_order: 1, archived_at: null };
      const created = await withCompany(db, "a", (s) => createRow(s, ctx, "stations", station, "Station Grill"));
      const renamed = await withCompany(db, "a", (s) =>
        updateRow(s, ctx, "stations", "st-1", { name: "Grill & plancha" }, "Station Grill"),
      );
      expect(
        await withCompany(db, "a", (s) => updateRow(s, ctx, "stations", "st-1", { name: "Grill & plancha" }, "Station Grill")),
      ).toBeNull();

      const name = () => withCompany(db, "a", (s) => s.selectFrom("stations").select("name").where("id", "=", "st-1").executeTakeFirst());
      // Undoing the creation while a later rename stands would lose the rename.
      await expect(withCompany(db, "a", (s) => undoChange(s, ctx, created))).rejects.toBeInstanceOf(HistoryConflictError);

      const undo = await withCompany(db, "a", (s) => undoChange(s, ctx, renamed!));
      expect(await name()).toEqual({ name: "Grill" });
      await expect(withCompany(db, "a", (s) => undoChange(s, ctx, renamed!))).rejects.toThrow(/already/);
      await withCompany(db, "a", (s) => undoChange(s, ctx, undo)); // redo
      expect(await name()).toEqual({ name: "Grill & plancha" });

      const removed = await withCompany(db, "a", (s) => deleteRow(s, ctx, "stations", "st-1", "Station Grill"));
      expect(await name()).toBeUndefined();
      await withCompany(db, "a", (s) => undoChange(s, ctx, removed!));
      expect(await name()).toEqual({ name: "Grill & plancha" });

      const list = await withCompany(db, "a", (s) => listChanges(s, { entity: "stations" }));
      expect(list.map((c) => [c.op, c.undone])).toEqual([
        ["create", false],
        ["delete", true],
        ["update", false],
        ["update", true],
        ["update", true],
        ["create", false],
      ]);
      expect(await withCompany(db, "b", (s) => listChanges(s))).toEqual([]);
      await expect(withCompany(db, "a", (s) => s.updateTable("changes").set({ label: "x" }).execute())).rejects.toThrow(/append-only/);
    });

    it("undoes a change recorded before a column was added, but still refuses after a real edit", async () => {
      const ctx: ChangeContext = { userId: "u1", source: "app", batchId: "b-old", now };
      const row = { id: "st-old", site_id: "site-a", name: "Pass 2", sort_order: 2, archived_at: null };
      const { archived_at: _a, ...recorded } = row; // an older recording has no `archived_at`, as if that column came later
      await withCompany(db, "a", async (s) => {
        await s.insertInto("stations", row).execute();
        await s
          .insertInto("changes", {
            id: "ch-old",
            batch_id: "b-old",
            user_id: "u1",
            source: "app",
            entity: "stations",
            entity_id: "st-old",
            op: "update",
            label: "Station Pass",
            before: JSON.stringify({ ...recorded, name: "Pass" }),
            after: JSON.stringify(recorded),
            reverts: null,
            at: now,
          })
          .execute();
      });
      const name = () => withCompany(db, "a", (s) => s.selectFrom("stations").select("name").where("id", "=", "st-old").executeTakeFirst());
      await withCompany(db, "a", (s) => undoChange(s, ctx, "ch-old"));
      expect(await name()).toEqual({ name: "Pass" });
      // A real edit since the recording still blocks the undo.
      await withCompany(db, "a", (s) =>
        s
          .insertInto("changes", {
            id: "ch-old2",
            batch_id: "b-old2",
            user_id: "u1",
            source: "app",
            entity: "stations",
            entity_id: "st-old",
            op: "update",
            label: "Station Pass",
            before: JSON.stringify({ ...recorded, name: "Pass" }),
            after: JSON.stringify({ ...recorded, name: "Pass 3" }),
            reverts: null,
            at: now,
          })
          .execute(),
      );
      await expect(withCompany(db, "a", (s) => undoChange(s, ctx, "ch-old2"))).rejects.toBeInstanceOf(HistoryConflictError);
    });

    it("returns timestamps as numbers", async () => {
      const site = await withCompany(db, "a", (s) => s.selectFrom("sites").select("created_at").executeTakeFirstOrThrow());
      expect(site.created_at).toBe(now);
    });

    it("records events in order and refuses to change them", async () => {
      await withCompany(db, "a", async (s) => {
        for (const [i, type] of ["order.opened", "line.added", "order.fired"].entries()) {
          await s
            .insertInto("events", {
              id: `ev-${i}`,
              site_id: "site-a",
              device_id: "kds-1",
              device_seq: i,
              user_id: null,
              type,
              business_date: "2026-12-08",
              training: 0,
              payload: "{}",
              at: now + i,
              recorded_at: now,
            })
            .execute();
        }
      });
      const rows = await withCompany(db, "a", (s) => s.selectFrom("events").select(["seq", "type"]).orderBy("seq").execute());
      expect(rows.map((r) => r.type)).toEqual(["order.opened", "line.added", "order.fired"]);
      expect(rows[0]!.seq).toBeLessThan(rows[2]!.seq);

      await expect(withCompany(db, "a", (s) => s.updateTable("events").set({ type: "x" }).execute())).rejects.toThrow(/append-only/);
      await expect(withCompany(db, "a", (s) => s.deleteFrom("events").execute())).rejects.toThrow(/append-only/);
    });

    it("refuses an event id that was already recorded", async () => {
      const add = () =>
        withCompany(db, "a", (s) =>
          s
            .insertInto("events", {
              id: "dup",
              site_id: null,
              device_id: null,
              device_seq: null,
              user_id: null,
              type: "t",
              business_date: null,
              training: 0,
              payload: "{}",
              at: now,
              recorded_at: now,
            })
            .execute(),
        );
      await add();
      await expect(add()).rejects.toThrow();
    });

    it("gives a site a fiscal mode and a till its numbered menus", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await s.selectFrom("sites").select(["fiscal_mode", "till_cash", "receipt_language"]).executeTakeFirstOrThrow()).toEqual({
          fiscal_mode: "none",
          till_cash: 1,
          receipt_language: null,
        });
        await s.updateTable("sites").set({ fiscal_mode: "own_till", receipt_language: "nl" }).execute();
      });
      await expect(
        withCompany(db, "a", (s) =>
          s
            .updateTable("sites")
            .set({ fiscal_mode: "both" as never })
            .execute(),
        ),
      ).rejects.toThrow();
      await expect(
        withCompany(db, "a", (s) =>
          s
            .updateTable("sites")
            .set({ receipt_language: "en" as never })
            .execute(),
        ),
      ).rejects.toThrow();

      const version = (company: string, id: string, number: number) =>
        withCompany(db, company, (s) =>
          s
            .insertInto("menu_versions", {
              id,
              site_id: `site-${company}`,
              number,
              snapshot: "{}",
              sha256: "0".repeat(64),
              published_at: now,
              published_by: null,
            })
            .execute(),
        );
      await version("a", "mv-1", 1);
      await version("a", "mv-2", 2);
      await version("b", "mv-b1", 1);
      await expect(version("a", "mv-3", 2)).rejects.toThrow();
      expect((await withCompany(db, "b", (s) => s.selectFrom("menu_versions").select("id").execute())).map((r) => r.id)).toEqual(["mv-b1"]);

      const menuGroup = (id: string, code: string) =>
        withCompany(db, "a", (s) => s.insertInto("menu_groups", { id, code, name: "Food", archived_at: null, created_at: now }).execute());
      await menuGroup("d1", "1");
      await expect(menuGroup("d2", "1")).rejects.toThrow();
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
        expect(companyTables.length).toBeGreaterThanOrEqual(14);
        for (const r of companyTables) expect([r.relname, r.relrowsecurity, r.relforcerowsecurity]).toEqual([r.relname, true, true]);
      });
    }
  });
}

describe("businessDate", () => {
  const at = (iso: string) => Date.parse(iso);
  it("books sales after midnight on the previous business day", () => {
    // 02:30 in Brussels on 9 December (UTC+1) belongs to 8 December when the day starts at 05:00.
    expect(businessDate(at("2026-12-09T01:30:00Z"), "Europe/Brussels", 300)).toBe("2026-12-08");
    expect(businessDate(at("2026-12-09T04:30:00Z"), "Europe/Brussels", 300)).toBe("2026-12-09");
  });
  it("follows the site's time zone, across summer time", () => {
    expect(businessDate(at("2026-07-01T03:30:00Z"), "Europe/Brussels", 300)).toBe("2026-07-01");
    expect(businessDate(at("2026-07-01T03:30:00Z"), "America/Toronto", 300)).toBe("2026-06-30");
  });
});

describe("seal", () => {
  const key = Buffer.alloc(32, 7).toString("base64");
  const sealer = sealerFromKey(key);

  it("opens what it sealed, in the same place only", () => {
    const sealed = sealer.seal("85.07.30-033.28", "staff.national_number:s1");
    expect(sealed).not.toContain("85.07.30");
    expect(sealer.open(sealed, "staff.national_number:s1")).toBe("85.07.30-033.28");
    expect(() => sealer.open(sealed, "staff.national_number:s2")).toThrow();
  });

  it("gives a different result each time and rejects tampering", () => {
    const a = sealer.seal("BE68539007547034", "staff.iban:s1");
    expect(a).not.toBe(sealer.seal("BE68539007547034", "staff.iban:s1"));
    // Flip a byte of the sealed body: changing the last base64 letter may only touch padding bits.
    const raw = Buffer.from(a.split(":")[1]!, "base64url");
    raw[raw.length - 1]! ^= 1;
    const tampered = `${a.split(":")[0]}:${raw.toString("base64url")}`;
    expect(() => sealer.open(tampered, "staff.iban:s1")).toThrow();
    expect(() => sealerFromKey(Buffer.alloc(32, 8).toString("base64")).open(a, "staff.iban:s1")).toThrow();
  });

  it("seals a file's bytes the same way", () => {
    const plain = new Uint8Array([37, 80, 68, 70, 0, 255, 1, 2, 3]);
    const sealed = sealer.sealBytes(plain, "staff_files.data:f1");
    expect(sealed.length).toBe(plain.length + 29);
    expect(Buffer.from(sealed).includes(Buffer.from(plain))).toBe(false);
    expect(Buffer.from(sealer.openBytes(sealed, "staff_files.data:f1")).equals(Buffer.from(plain))).toBe(true);
    expect(Buffer.from(sealed).equals(Buffer.from(sealer.sealBytes(plain, "staff_files.data:f1")))).toBe(false);
    expect(() => sealer.openBytes(sealed, "staff_files.data:f2")).toThrow();
    const tampered = Uint8Array.from(sealed);
    tampered[tampered.length - 1]! ^= 1;
    expect(() => sealer.openBytes(tampered, "staff_files.data:f1")).toThrow();
    expect(() => sealer.openBytes(new Uint8Array([9, 1, 2]), "staff_files.data:f1")).toThrow();
    expect(() => sealerFromKey(Buffer.alloc(32, 8).toString("base64")).openBytes(sealed, "staff_files.data:f1")).toThrow();
  });

  it("refuses a key of the wrong length", () => {
    expect(() => sealerFromKey(Buffer.alloc(16).toString("base64"))).toThrow(/32/);
  });
});
