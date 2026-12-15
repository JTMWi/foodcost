import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { DbKind } from "../connect.ts";
import { enableCompanyIsolation } from "./isolation.ts";

/**
 * Web push (ADR 0033). `push_subscriptions`: one row per phone or browser a person switched notifications on for;
 * the address is the browser maker's and a secret, so it is found by its hash. `push_outbox`: what waits to go out,
 * queued inside the transaction of what it is about and sent by a timer outside any transaction, like mail.
 * `key` makes queuing the same push twice a no-op.
 */
export const push = (kind: DbKind): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("push_subscriptions")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("app", "text", (c) => c.notNull())
      .addColumn("endpoint", "text", (c) => c.notNull())
      .addColumn("endpoint_hash", "text", (c) => c.notNull())
      .addColumn("p256dh", "text", (c) => c.notNull())
      .addColumn("auth", "text", (c) => c.notNull())
      .addColumn("label", "text", (c) => c.notNull())
      .addColumn("failures", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("last_ok_at", "bigint")
      .addUniqueConstraint("push_subscriptions_one", ["company_id", "endpoint_hash"])
      .execute();
    await db.schema.createIndex("push_subscriptions_person").on("push_subscriptions").columns(["company_id", "user_id"]).execute();
    await db.schema
      .createTable("push_outbox")
      .addColumn("id", "text", (c) => c.primaryKey())
      .addColumn("company_id", "text", (c) => c.notNull().references("companies.id").onDelete("cascade"))
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("kind", "text", (c) => c.notNull())
      .addColumn("title", "text", (c) => c.notNull())
      .addColumn("body", "text", (c) => c.notNull())
      .addColumn("url", "text", (c) => c.notNull())
      .addColumn("tag", "text")
      .addColumn("key", "text", (c) => c.notNull())
      .addColumn("status", "text", (c) => c.notNull())
      .addColumn("attempts", "integer", (c) => c.notNull().defaultTo(0))
      .addColumn("next_try_at", "bigint", (c) => c.notNull())
      .addColumn("last_error", "text")
      .addColumn("created_at", "bigint", (c) => c.notNull())
      .addColumn("sent_at", "bigint")
      .addUniqueConstraint("push_outbox_one", ["company_id", "key"])
      .execute();
    await db.schema.createIndex("push_outbox_due").on("push_outbox").columns(["status", "next_try_at"]).execute();
    if (kind === "postgres") {
      await enableCompanyIsolation(db, "push_subscriptions");
      await enableCompanyIsolation(db, "push_outbox");
    }
  },
  async down(db: Kysely<any>) {
    await db.schema.dropTable("push_outbox").ifExists().execute();
    await db.schema.dropTable("push_subscriptions").ifExists().execute();
  },
});
