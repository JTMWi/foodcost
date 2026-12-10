import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { listServerCopies, startNightlyBackups, writeServerCopy } from "@foodcost/backup";
import { connect, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { createIngredient, listIngredients } from "@foodcost/kitchen";

/*
 * The nightly copy of the whole database is what brings a lost server back,
 * accounts included: started on the copy alone, the same person signs in with
 * the same password and finds their data.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const SECRET = "y".repeat(40);
const dir = mkdtempSync(join(tmpdir(), "fc-server-copy-"));
const backups = join(dir, "backups");
let db: Db;
let companyId = "";
const cfg = (d: Db): AuthConfig => ({ db: d, secret: SECRET, baseURL: BASE });

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: join(dir, "live.db") });
  await migrateToLatest(db);
  await migrateAuth(cfg(db));
  const auth = createAuth(cfg(db));
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  const cookie = o.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = company!.id;
  await withCompany(db, companyId, (s) =>
    createIngredient(s, { userId: null, source: "app", batchId: "b1" }, { name: "Flour", pack: { priceCents: 1250, qty: 25, unit: "kg" } }),
  );
}, 30_000);
afterAll(async () => {
  await db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("whole-database copy", () => {
  it("writes a copy that only the app's user can read, with what was saved a moment ago", async () => {
    // Written just before the copy, and not yet moved from the -wal file into the main file.
    await withCompany(db, companyId, (s) =>
      createIngredient(
        s,
        { userId: null, source: "app", batchId: "b2" },
        { name: "Just saved", pack: { priceCents: 100, qty: 1, unit: "kg" } },
      ),
    );
    const copy = await writeServerCopy(db, backups, 3, new Date(2026, 0, 5, 2, 30, 0));
    expect(copy).toMatchObject({ name: "foodcost-server-20260105-023000.db" });
    expect(copy!.size).toBeGreaterThan(50_000);
    expect(statSync(copy!.path).mode & 0o777).toBe(0o600);
    expect(statSync(join(backups, "server")).mode & 0o077).toBe(0);

    const restored = connect({ kind: "sqlite", path: copy!.path });
    try {
      // Nothing to migrate: the copy is at the same version.
      expect((await migrateToLatest(restored)).results).toEqual([]);
      const names = (await withCompany(restored, companyId, (s) => listIngredients(s, { withPrices: true }))).map((i) => i.name);
      expect(names.sort()).toEqual(["Flour", "Just saved"]);
      // The account came along: the same password signs in on the copy.
      const signedIn = await createAuth(cfg(restored)).api.signInEmail({ body: { email: "owner@example.com", password: PASSWORD } });
      expect(signedIn.user.email).toBe("owner@example.com");
    } finally {
      await restored.close();
    }
  });

  it("keeps the newest copies and removes older ones", async () => {
    for (const day of [6, 7, 8, 9]) await writeServerCopy(db, backups, 3, new Date(2026, 0, day, 2, 30, 0));
    expect(listServerCopies(backups).map((c) => c.name)).toEqual([
      "foodcost-server-20260109-023000.db",
      "foodcost-server-20260108-023000.db",
      "foodcost-server-20260107-023000.db",
    ]);
  });

  it("leaves no half-written file behind when the copy can't be made", async () => {
    // A leftover from a run that was cut off is replaced, not tripped over.
    writeFileSync(join(backups, "server", "foodcost-server-20260110-023000.db.part"), "cut off");
    const copy = await writeServerCopy(db, backups, 3, new Date(2026, 0, 10, 2, 30, 0));
    expect(copy!.name).toBe("foodcost-server-20260110-023000.db");
    expect(listServerCopies(backups)).toHaveLength(3);
  });

  it("is made by the nightly job, once a day", async () => {
    const nightly = join(dir, "nightly");
    const said: unknown[] = [];
    const stop = startNightlyBackups({ db, dir: nightly, sealer: null, keep: 2 }, { h: 0, m: 0 }, (m, d) => said.push([m, d]), 20);
    try {
      await expect.poll(() => listServerCopies(nightly).length, { timeout: 10_000 }).toBe(1);
      await new Promise((r) => setTimeout(r, 200));
      expect(listServerCopies(nightly)).toHaveLength(1);
      expect(JSON.stringify(said)).toContain("foodcost-server-");
    } finally {
      stop();
    }
  });
});
