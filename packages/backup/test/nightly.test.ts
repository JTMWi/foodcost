import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient } from "@foodcost/kitchen";
import {
  BACKED_UP_SETTINGS,
  backupNotice,
  brokenPassphrases,
  clearPassphrase,
  decodeBackup,
  encryptionState,
  gatherBackup,
  listBackupFiles,
  makeBackup,
  nightlyBackups,
  openBackup,
  OVERDUE_MS,
  PassphraseBrokenError,
  PassphraseNeededError,
  restoreBackup,
  readLastRun,
  readLocations,
  readServerCopyStatus,
  removeLocation,
  safeError,
  saveLocation,
  setPassphrase,
  writeBackupFile,
  type BackupEnv,
  type LastRun,
} from "../src/index.ts";

/*
 * Backups that cannot fail silently: a business that chose encryption never gets a plain file, a file is read
 * back before it counts, and how each night went is written down, tried again and told to the owner.
 */
const keyA = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const keyB = sealerFromKey(Buffer.alloc(32, 8).toString("base64"));
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `b${++n}` });
const HOUR = 3600_000;
const MIN = 60_000;

/** A place backups are copied to, standing in for a NAS: it keeps what it was sent, or refuses when told to. */
const remote = { puts: [] as string[], refuse: false };
let server: Server;
let remoteUrl = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      if (req.method === "PROPFIND") {
        res.writeHead(207, { "content-type": "application/xml" });
        return res.end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"></d:multistatus>');
      }
      if (req.method === "PUT") {
        if (remote.refuse) {
          res.writeHead(507);
          return res.end("full");
        }
        remote.puts.push(decodeURIComponent(req.url!.split("/").pop()!));
        res.writeHead(201);
        return res.end();
      }
      res.writeHead(200);
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  remoteUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/backups`;
});
afterAll(() => new Promise((r) => server.close(r)));

describe("what is kept of an error", () => {
  it("drops what follows ? in an address, a name and password before @, and anything past 300 characters", () => {
    const e = new Error(
      "PUT https://bob:hunter2@nas.example.com/dav/f.zip failed; https://acct.blob.core.windows.net/c/f.zip?sv=2024&sig=SECRETSIG answered 403",
    );
    expect(safeError(e)).toBe("PUT https://nas.example.com/dav/f.zip failed; https://acct.blob.core.windows.net/c/f.zip answered 403");
    expect(safeError("the request had token=abc123 and password=hunter2 in it")).toBe("the request had token=… and password=… in it");
    expect(safeError("x".repeat(500))).toHaveLength(300);
  });
});

describe("what the owner is told", () => {
  const at = 1_800_000_000_000;
  const good: LastRun = { at, ok: true, file: "foodcost-auto-20270115-023000.zip", error: "", copies: [] };
  const base = { encryption: "off" as const, nightly: true, lastRun: good, newestNightly: at };

  it("calls a nightly backup overdue after 36 hours: not at 35, at 37", () => {
    expect(OVERDUE_MS).toBe(36 * HOUR);
    expect(backupNotice(base, at + 35 * HOUR)).toEqual({ notice: null, overdue: false });
    expect(backupNotice(base, at + 37 * HOUR)).toEqual({ notice: "overdue", overdue: true });
  });
  it("is never overdue when nightly backups are off, or for a business that never had one", () => {
    expect(backupNotice({ ...base, nightly: false }, at + 100 * HOUR)).toEqual({ notice: null, overdue: false });
    expect(backupNotice({ ...base, lastRun: null, newestNightly: null }, at + 100 * HOUR)).toEqual({ notice: null, overdue: false });
  });
  it("goes by the last attempt when there is no nightly file at all", () => {
    const failed = { ...good, ok: false, file: "", error: "disk full" };
    expect(backupNotice({ ...base, lastRun: failed, newestNightly: null }, at + 37 * HOUR)).toEqual({ notice: "failed", overdue: true });
  });
  it("says the worst thing first: passphrase, failed, overdue, a copy that did not arrive", () => {
    const failed = { ...good, ok: false, file: "", error: "disk full" };
    const copy = { ...good, copies: [{ id: "l1", name: "NAS", ok: false }] };
    expect(backupNotice({ ...base, encryption: "broken", lastRun: failed }, at).notice).toBe("broken");
    expect(backupNotice({ ...base, lastRun: failed }, at + 37 * HOUR).notice).toBe("failed");
    expect(backupNotice({ ...base, lastRun: copy }, at + 37 * HOUR).notice).toBe("overdue");
    expect(backupNotice({ ...base, lastRun: copy }, at).notice).toBe("copyFailed");
    expect(backupNotice({ ...base, lastRun: { ...good, copies: [{ id: "l1", name: "NAS", ok: true }] } }, at).notice).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`backups that cannot fail silently, on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const dirs: string[] = [];
    const folder = () => {
      const d = mkdtempSync(join(tmpdir(), "fc-nightly-"));
      dirs.push(d);
      return d;
    };
    const files = (dir: string, company: string) => (existsSync(join(dir, company)) ? readdirSync(join(dir, company)).sort() : []);
    const lastRun = (company: string) => withCompany(db, company, readLastRun);

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const c of ["a", "b"]) {
        await admin.kysely
          .insertInto("companies")
          .values({
            id: c,
            name: `Business ${c}`,
            slug: c,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
        await withCompany(db, c, (s) => createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 120, qty: 1, unit: "kg" } }));
      }
    });
    afterAll(async () => {
      await close();
      for (const d of dirs) rmSync(d, { recursive: true, force: true });
    });

    it("keeps a location's saved password from following a changed address, bucket or account", async () => {
      const made = await withCompany(db, "b", (s) =>
        saveLocation(s, keyA, {
          name: "Cloud",
          type: "s3",
          cfg: { endpoint: "https://s3.example.com", bucket: "mine", accessKey: "AK" },
          secret: "sekret",
        }),
      );
      const edit = (cfg: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
        withCompany(db, "b", (s) =>
          saveLocation(s, keyA, {
            id: made.id,
            type: "s3",
            cfg: { endpoint: "https://s3.example.com", bucket: "mine", accessKey: "AK", ...cfg },
            ...extra,
          }),
        );
      // Another address, bucket or account with no new secret: refused, and what was stored is untouched.
      for (const cfg of [{ endpoint: "https://evil.example.org" }, { bucket: "theirs" }, { accessKey: "OTHER" }])
        await expect(edit(cfg), JSON.stringify(cfg)).rejects.toMatchObject({
          field: "secret",
          message: "Enter the password or key for the new address.",
        });
      const kept = (await withCompany(db, "b", readLocations)).find((l) => l.id === made.id)!;
      expect(kept.cfg).toMatchObject({ endpoint: "https://s3.example.com", bucket: "mine", accessKey: "AK" });
      expect(kept.secret).not.toBe("");
      // The same place (a new name, a different prefix) keeps the secret without asking; a new secret saves a new place.
      await expect(edit({ prefix: "weekly" }, { name: "Cloud 2" })).resolves.toMatchObject({ name: "Cloud 2" });
      await expect(edit({ endpoint: "https://other.example.net" }, { secret: "new-secret" })).resolves.toBeTruthy();
      await withCompany(db, "b", (s) => removeLocation(s, made.id));
    });

    it("makes no backup, plain or otherwise, when the passphrase was sealed with another key, until it is set again", async () => {
      const dir = folder();
      remote.puts = [];
      await withCompany(db, "a", async (s) => {
        await setPassphrase(s, keyA, { passphrase: "correct horse", again: "correct horse" });
        await saveLocation(s, keyA, { name: "NAS", type: "webdav", cfg: { url: remoteUrl }, auto: true, allowPrivate: true });
      });
      // The server comes back with another seal key.
      const env: BackupEnv = { db, dir, sealer: keyB, keep: 3 };
      expect(await withCompany(db, "a", (s) => encryptionState(s, keyA))).toBe("on");
      expect(await withCompany(db, "a", (s) => encryptionState(s, keyB))).toBe("broken");
      expect(await withCompany(db, "a", (s) => encryptionState(s, null))).toBe("broken");
      expect(await withCompany(db, "b", (s) => encryptionState(s, keyB))).toBe("off");
      expect(await brokenPassphrases(env)).toEqual(["a"]);

      const refused = await makeBackup(env, "a", "manual").catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(PassphraseBrokenError);
      expect((refused as Error).message).toBe(
        "This business chose encrypted backups, but the passphrase can't be opened with this server's key. No backup was made. " +
          "Put the earlier FOODCOST_SEAL_KEY back, or set the passphrase again.",
      );
      await expect(makeBackup({ ...env, sealer: null }, "a", "auto")).rejects.toBeInstanceOf(PassphraseBrokenError);
      expect(files(dir, "a")).toEqual([]);
      expect(remote.puts).toEqual([]);
      // A backup someone brings along still opens with the passphrase they type.
      const old = await makeBackup({ db, dir: folder(), sealer: keyA, keep: 3 }, "a", "manual");
      expect(remote.puts).toEqual([old.name]);
      const oldBytes = readFileSync(join(dirs.at(-1)!, "a", old.name));
      await expect(openBackup(env, "a", oldBytes)).rejects.toThrow(/encrypted/);
      expect((await openBackup(env, "a", oldBytes, "correct horse")).tables.ingredients).toHaveLength(1);

      // A restore in that state: no safety copy without a typed passphrase, and never a plain one.
      const ctx: ChangeContext = { userId: null, source: "app", batchId: "restore-broken" };
      const bundle = await openBackup(env, "a", oldBytes, "correct horse");
      const asked = await restoreBackup(env, "a", bundle, { mode: "merge" }, ctx).catch((e: unknown) => e);
      expect(asked).toBeInstanceOf(PassphraseNeededError);
      expect(asked).toMatchObject({ field: "passphrase" });
      await expect(restoreBackup(env, "a", bundle, { mode: "merge" }, ctx, "short")).rejects.toThrow(/at least 8 characters/);
      expect(files(dir, "a")).toEqual([]);
      // With one typed, the safety copy is encrypted with it, and nothing is saved.
      const copy = await makeBackup(env, "a", "pre-restore", new Date(), null, "typed for this restore");
      expect(copy.name.endsWith(".zip.enc")).toBe(true);
      expect(files(dir, "a")).toEqual([copy.name]);
      const safety = readFileSync(join(dir, "a", copy.name));
      await expect(openBackup(env, "a", safety, "correct horse")).rejects.toThrow();
      expect((await openBackup(env, "a", safety, "typed for this restore")).tables.ingredients).toHaveLength(1);
      expect(await withCompany(db, "a", (s) => encryptionState(s, keyB))).toBe("broken");
      // The typed passphrase is for the safety copy only: a backup by hand is still refused.
      await expect(makeBackup(env, "a", "manual", new Date(), null, "typed for this restore")).rejects.toBeInstanceOf(
        PassphraseBrokenError,
      );
      rmSync(join(dir, "a", copy.name));

      // Setting the passphrase again works in that state, and the next backup is encrypted with the new one.
      remote.puts = [];
      await withCompany(db, "a", (s) => setPassphrase(s, keyB, { passphrase: "battery staple", again: "battery staple" }));
      expect(await withCompany(db, "a", (s) => encryptionState(s, keyB))).toBe("on");
      expect(await brokenPassphrases(env)).toEqual([]);
      const made = await makeBackup(env, "a", "manual");
      expect(made.encrypted).toBe(true);
      expect(files(dir, "a")).toEqual([made.name]);
      expect(made.name.endsWith(".zip.enc")).toBe(true);
      expect(remote.puts).toEqual([made.name]);
      const bytes = readFileSync(join(dir, "a", made.name));
      await expect(decodeBackup(bytes, ["correct horse"])).rejects.toThrow(/doesn't open/);
      expect((await decodeBackup(bytes, ["battery staple"])).tables.ingredients).toHaveLength(1);

      await withCompany(db, "a", async (s) => {
        await clearPassphrase(s);
        for (const l of await readLocations(s)) await removeLocation(s, l.id);
      });
    });

    it("removes a file that does not read back as written, and leaves the older good files alone", async () => {
      const dir = folder();
      const env: BackupEnv = { db, dir, sealer: keyA, keep: 2 };
      await makeBackup(env, "a", "auto", new Date(2026, 10, 1, 2, 30));
      await makeBackup(env, "a", "auto", new Date(2026, 10, 2, 2, 30));
      const good = ["foodcost-auto-20261101-023000.zip", "foodcost-auto-20261102-023000.zip"];
      expect(files(dir, "a")).toEqual(good);

      // A disk that keeps only the first half of what it is given.
      const half: BackupEnv = {
        ...env,
        writeFile: (root, id, kind, bytes, enc, now) => writeBackupFile(root, id, kind, bytes.subarray(0, bytes.length >> 1), enc, now),
      };
      await expect(makeBackup(half, "a", "auto", new Date(2026, 10, 3, 2, 30))).rejects.toThrow(
        /did not read back as it was written.*removed/,
      );
      // Not there, and it pushed no good file out although only two are kept.
      expect(files(dir, "a")).toEqual(good);

      // The same with encryption on: half an encrypted file doesn't open either.
      await withCompany(db, "a", (s) => setPassphrase(s, keyA, { passphrase: "correct horse", again: "correct horse" }));
      await expect(makeBackup(half, "a", "auto", new Date(2026, 10, 3, 2, 30))).rejects.toThrow(/did not read back/);
      expect(files(dir, "a")).toEqual(good);
      await withCompany(db, "a", clearPassphrase);

      // A whole file passes, and only then the oldest goes.
      await makeBackup(env, "a", "auto", new Date(2026, 10, 3, 2, 30));
      expect(files(dir, "a")).toEqual(["foodcost-auto-20261102-023000.zip", "foodcost-auto-20261103-023000.zip"]);
    });

    it("writes a failed night down, tries again after 15 minutes, and stops after three more tries", async () => {
      const dir = folder();
      // Business a's passphrase can't be opened on this server; business b is fine.
      await withCompany(db, "a", (s) => setPassphrase(s, keyA, { passphrase: "correct horse", again: "correct horse" }));
      const env: BackupEnv = { db, dir, sealer: keyB, keep: 3 };
      const said: [string, unknown][] = [];
      // Today, so the files (dated by the real clock) count as tonight's.
      const start = new Date();
      start.setHours(2, 0, 0, 0);
      let now = start.getTime();
      const job = nightlyBackups(
        env,
        { h: 2, m: 30 },
        (m, d) => void said.push([m, d]),
        () => new Date(now),
      );
      const failures = () => said.filter(([m, d]) => m === "warning" && String(d).includes("Nightly backup failed for company a")).length;
      const at = (minutes: number) => start.getTime() + minutes * MIN;

      await job.tick(); // 02:00: not time yet
      expect(await lastRun("a")).toBeNull();
      expect(files(dir, "b")).toEqual([]);

      now = at(30); // 02:30
      await job.tick();
      const failed = await lastRun("a");
      expect(failed).toEqual({
        at: at(30),
        ok: false,
        file: "",
        error:
          "This business chose encrypted backups, but the passphrase can't be opened with this server's key. No backup was made. " +
          "Put the earlier FOODCOST_SEAL_KEY back, or set the passphrase again.",
        copies: [],
      });
      expect(files(dir, "a")).toEqual([]);
      const b = await lastRun("b");
      expect(b).toMatchObject({ at: at(30), ok: true, error: "", copies: [] });
      expect(files(dir, "b")).toEqual([b!.file]);
      expect(failures()).toBe(1);
      if (target.name === "sqlite") {
        expect(readServerCopyStatus(dir)).toEqual({ at: at(30), ok: true });
        expect(statSync(join(dir, "server", "status.json")).mode & 0o777).toBe(0o600);
      } else expect(readServerCopyStatus(dir)).toBeNull();

      now = at(40); // 02:40: too soon
      await job.tick();
      expect(failures()).toBe(1);

      for (const [minutes, tries] of [
        [45, 2],
        [60, 3],
        [75, 4],
      ] as const) {
        now = at(minutes - 1);
        await job.tick();
        expect(failures()).toBe(tries - 1);
        now = at(minutes);
        await job.tick();
        expect(failures()).toBe(tries);
        expect((await lastRun("a"))!.at).toBe(at(minutes));
      }
      // Three tries after the first: that was the last one tonight.
      for (const minutes of [90, 105, 300]) {
        now = at(minutes);
        await job.tick();
      }
      expect(failures()).toBe(4);
      expect(await lastRun("a")).toMatchObject({ at: at(75), ok: false });
      // Business b was not backed up a second time along the way.
      expect(files(dir, "b")).toHaveLength(1);
      expect(backupNotice({ encryption: "off", nightly: true, lastRun: await lastRun("a"), newestNightly: null }, at(300)).notice).toBe(
        "failed",
      );
      await withCompany(db, "a", clearPassphrase);
    });

    it("clears the failure when the next try goes well, and never keeps a password or signed address in what it writes down", async () => {
      const dir = folder();
      let disk: "broken" | "fine" = "broken";
      const env: BackupEnv = {
        db,
        dir,
        sealer: keyA,
        keep: 3,
        writeFile(root, id, kind, bytes, enc, when) {
          if (disk === "broken" && id === "a")
            throw new Error(
              `PUT https://bob:hunter2@nas.example.com/f.zip?sv=2024&sig=SECRETSIG refused. ${"The disk is full. ".repeat(40)}`,
            );
          return writeBackupFile(root, id, kind, bytes, enc, when);
        },
      };
      const start = new Date();
      start.setHours(2, 30, 0, 0);
      let now = start.getTime();
      const job = nightlyBackups(
        env,
        { h: 2, m: 30 },
        () => {},
        () => new Date(now),
      );

      await job.tick();
      const failed = (await lastRun("a"))!;
      expect(failed.ok).toBe(false);
      expect(failed.error.startsWith("PUT https://nas.example.com/f.zip refused. The disk is full.")).toBe(true);
      expect(failed.error).toHaveLength(300);
      const stored = JSON.stringify(
        await withCompany(db, "a", (s) =>
          s.selectFrom("company_settings").select(["key", "value"]).where("key", "=", "backup.lastRun").execute(),
        ),
      );
      expect(stored).not.toContain("hunter2");
      expect(stored).not.toContain("SECRETSIG");

      disk = "fine";
      now += 15 * MIN;
      await job.tick();
      const good = (await lastRun("a"))!;
      expect(good).toMatchObject({ at: now, ok: true, error: "", copies: [] });
      expect(files(dir, "a")).toEqual([good.file]);
      const newest = listBackupFiles(dir, "a")[0]!.at;
      expect(backupNotice({ encryption: "off", nightly: true, lastRun: good, newestNightly: newest }, newest + HOUR)).toEqual({
        notice: null,
        overdue: false,
      });
      // Nothing more is tried tonight.
      now += 15 * MIN;
      await job.tick();
      expect(files(dir, "a")).toHaveLength(1);

      // The record is about this server: it is not part of a backup.
      expect(BACKED_UP_SETTINGS).not.toContain("backup.lastRun");
      const bundle = await withCompany(db, "a", (s) =>
        gatherBackup(s, { id: "a", name: "Business a", currency: "EUR", pricesIncludeTax: true }),
      );
      expect(bundle.tables.company_settings.map((r) => r.key)).not.toContain("backup.lastRun");
    });

    it("says which place a copy did not reach, and writes down a whole-server copy that failed", async () => {
      const dir = folder();
      await withCompany(db, "b", (s) =>
        saveLocation(s, keyA, { name: "NAS", type: "webdav", cfg: { url: remoteUrl }, auto: true, allowPrivate: true }),
      );
      const [nas] = await withCompany(db, "b", readLocations);
      remote.refuse = true;
      const start = new Date();
      start.setHours(2, 30, 0, 0);
      // The whole-server copy can't be written tonight: something that is no file has its temporary name.
      const pad = (v: number) => String(v).padStart(2, "0");
      const stamp = `${start.getFullYear()}${pad(start.getMonth() + 1)}${pad(start.getDate())}-023000`;
      mkdirSync(join(dir, "server", `foodcost-server-${stamp}.db.part`), { recursive: true });
      const said: string[] = [];
      const job = nightlyBackups(
        { db, dir, sealer: keyA, keep: 3 },
        { h: 2, m: 30 },
        (m, d) => void said.push(`${m} ${String(d)}`),
        () => start,
      );
      try {
        await job.tick();
      } finally {
        remote.refuse = false;
      }
      const run = (await lastRun("b"))!;
      // The backup itself is on the server; only the copy is missing.
      expect(run).toMatchObject({ ok: true, error: "", copies: [{ id: nas!.id, name: "NAS", ok: false }] });
      expect(files(dir, "b")).toEqual([run.file]);
      expect(backupNotice({ encryption: "off", nightly: true, lastRun: run, newestNightly: start.getTime() }, start.getTime()).notice).toBe(
        "copyFailed",
      );
      if (target.name === "sqlite") {
        expect(readServerCopyStatus(dir)).toEqual({ at: start.getTime(), ok: false });
        expect(said.some((l) => l.startsWith("warning The nightly copy of the whole database failed"))).toBe(true);
      }
      await withCompany(db, "b", (s) => removeLocation(s, nas!.id));
    });
  });
}
