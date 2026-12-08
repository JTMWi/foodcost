import { randomBytes } from "node:crypto";
import pg from "pg";
import { connect, migrateToLatest, type Db } from "../src/index.ts";

/**
 * Databases the tests run against. SQLite always; PostgreSQL when
 * FOODCOST_TEST_PG_URL points at a server where that user may create
 * databases and roles (CI starts one). On PostgreSQL the tests connect as a
 * normal role, like the app should, so row-level security is really applied.
 */
export interface Target {
  name: "sqlite" | "postgres";
  open(): Promise<{ db: Db; admin: Db; close(): Promise<void> }>;
}

const APP_ROLE = "foodcost_app_test";
const APP_PASSWORD = "app-test-only";

export const PG_URL = process.env.FOODCOST_TEST_PG_URL;

const sqlite: Target = {
  name: "sqlite",
  async open() {
    const db = connect({ kind: "sqlite", path: ":memory:" });
    await migrateToLatest(db);
    return { db, admin: db, close: () => db.close() };
  },
};

const postgres: Target = {
  name: "postgres",
  async open() {
    const name = `fc_test_${randomBytes(6).toString("hex")}`;
    const root = new pg.Client({ connectionString: PG_URL });
    await root.connect();
    await root.query(`create database ${name}`);
    await root.query(`do $$ begin
      if not exists (select from pg_roles where rolname = '${APP_ROLE}') then
        create role ${APP_ROLE} login password '${APP_PASSWORD}' nosuperuser nobypassrls;
      end if; end $$`);
    await root.end();

    const adminUrl = new URL(PG_URL!);
    adminUrl.pathname = `/${name}`;
    const admin = connect({ kind: "postgres", url: adminUrl.toString(), maxConnections: 2 });
    await migrateToLatest(admin);
    const grant = new pg.Client({ connectionString: adminUrl.toString() });
    await grant.connect();
    await grant.query(`grant usage on schema public to ${APP_ROLE};
      grant select, insert, update, delete on all tables in schema public to ${APP_ROLE};
      grant usage on all sequences in schema public to ${APP_ROLE};`);
    await grant.end();

    const appUrl = new URL(adminUrl);
    appUrl.username = APP_ROLE;
    appUrl.password = APP_PASSWORD;
    const db = connect({ kind: "postgres", url: appUrl.toString(), maxConnections: 4 });

    return {
      db,
      admin,
      async close() {
        await db.close();
        await admin.close();
        const c = new pg.Client({ connectionString: PG_URL });
        await c.connect();
        await c.query(`drop database if exists ${name} with (force)`);
        await c.end();
      },
    };
  },
};

export const TARGETS: Target[] = PG_URL ? [sqlite, postgres] : [sqlite];
