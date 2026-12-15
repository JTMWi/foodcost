import type { Context, Hono } from "hono";
import { withCompany, type ChangeContext, type CompanyScope, type Db, type Sealer } from "@foodcost/db";
import {
  analyseBackup,
  backupNotice,
  encryptionState,
  readLastRun,
  readServerCopyStatus,
  BACKUP_UPLOAD_MAX,
  checkName,
  clearPassphrase,
  deleteBackupFile,
  getBackupKeep,
  setBackupKeep,
  listBackupFiles,
  LOCATION_TYPES,
  locationById,
  locationFromInput,
  cleanParts,
  narrowBundle,
  PART_NEEDS,
  PARTS,
  makeBackup,
  nextBackupRun,
  openBackup,
  providerFor,
  publicLocation,
  readBackupFile,
  readLocations,
  removeLocation,
  restoreBackup,
  saveFetchedFile,
  saveLocation,
  setPassphrase,
  testProvider,
  NAME_RE,
  type BackupEnv,
  type Bundle,
  type Part,
  type LocationInput,
  type RestoreOptions,
} from "@foodcost/backup";
import { InputError } from "@foodcost/kitchen";
import type { SecurityEvent, Access } from "@foodcost/auth";
import type { SessionVars } from "./session.ts";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member } & SessionVars };
interface Helpers {
  allowed: (c: Context<Env>, resource: "settings" | "hr", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
  changeContext: (c: Context<Env>) => ChangeContext;
  company: (c: Context<Env>) => Promise<{ pricesIncludeTax: boolean }>;
  /** Null when the password was typed again recently; otherwise the 403 that asks for it. */
  passwordAgain: (c: Context<Env>) => Response | null;
  log: (c: Context<Env>, kind: string, detail?: SecurityEvent["detail"]) => Promise<void>;
}
export interface BackupSettings {
  /** BACKUP_DIR. */
  dir: string;
  /** BACKUP_KEEP: nightly backups kept on the server. */
  keep: number;
  /** BACKUP_TIME, or null when nightly backups are off. */
  time: { h: number; m: number } | null;
}

/** A backup opened for a restore: compared, waiting for the person's choices. Kept 30 minutes. */
interface Staged {
  companyId: string;
  userId: string;
  name: string;
  bundle: Bundle;
  /** The parts of it to restore; null for all it holds. */
  parts: Part[] | null;
  at: number;
}
const STAGE_MS = 30 * 60_000;

/**
 * Backups under /api/kitchen/backups, for owners and admins only: a backup
 * holds every price and staff record, and a restore can change all of it.
 */
export function backupRoutes(app: Hono<Env>, db: Db, sealer: Sealer | null, settings: BackupSettings, h: Helpers) {
  const env: BackupEnv = { db, dir: settings.dir, sealer, keep: settings.keep };
  const staged = new Map<string, Staged>();
  // A backup is held whole in memory while it is opened, made or restored (up to 256 MB, unpacked and
  // decrypted copies on top): one at a time on this server, so several at once can't exhaust its memory.
  let busy = false;
  async function oneAtATime(c: Context<Env>, fn: () => Promise<Response>): Promise<Response> {
    if (busy) return c.json({ error: "Another backup is being made or opened on this server. Try again in a minute." }, 429);
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  }
  const run = <T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>) => withCompany(db, c.get("member").companyId, fn);
  const ok = (c: Context<Env>) => h.allowed(c, "settings", "write") && h.allowed(c, "hr", "write");
  const cid = (c: Context<Env>) => c.get("member").companyId;

  function stage(c: Context<Env>, bundle: Bundle, name: string): string {
    const now = Date.now();
    for (const [k, v] of staged) if (now - v.at > STAGE_MS || v.companyId === cid(c)) staged.delete(k);
    const id = crypto.randomUUID();
    staged.set(id, { companyId: cid(c), userId: c.get("member").userId, name, bundle, parts: null, at: now });
    return id;
  }
  /**
   * What a restore of the staged backup would change, for the parts chosen so far. `info.parts` is what the file
   * holds (null: everything), `choose` the parts that can be picked from it, `chosen` the ones this answer is about
   * (null: all the file holds).
   */
  async function review(c: Context<Env>, id: string, s: Staged) {
    const co = await h.company(c);
    const { analysis, encryption } = await run(c, async (scope) => ({
      analysis: await analyseBackup(scope, narrowBundle(s.bundle, s.parts), sealer, co),
      encryption: await encryptionState(scope, sealer),
    }));
    const inFile = s.bundle.meta.parts ?? null;
    return c.json({
      id,
      name: s.name,
      ...analysis,
      info: { ...analysis.info, parts: inFile },
      choose: PARTS.filter((p) => !inFile || inFile.includes(p)).map((p) => ({ id: p, needs: PART_NEEDS[p] })),
      chosen: s.parts,
      // The saved passphrase can't be opened, so the safety copy of a restore needs one typed for it.
      needsPassphrase: encryption === "broken",
    });
  }
  async function compare(c: Context<Env>, bundle: Bundle, name: string) {
    const id = stage(c, bundle, name);
    return review(c, id, staged.get(id)!);
  }
  const download = (c: Context<Env>, name: string, bytes: Buffer) => {
    c.header("Content-Type", name.endsWith(".enc") ? "application/octet-stream" : "application/zip");
    c.header("Content-Disposition", `attachment; filename="${name}"`);
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Cache-Control", "private, no-store");
    return c.body(new Uint8Array(bytes));
  };

  /** What an owner or admin must be told about this business's backups (see `backupNotice`). */
  async function health(c: Context<Env>) {
    const [encryption, lastRun] = await run(c, async (s) => [await encryptionState(s, sealer), await readLastRun(s)] as const);
    const files = listBackupFiles(env.dir, cid(c));
    const newestNightly = files.find((f) => f.kind === "auto")?.at ?? null;
    return { files, encryption, lastRun, ...backupNotice({ encryption, nightly: !!settings.time, lastRun, newestNightly }) };
  }

  app.get("/backups", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const [locations, keep] = await run(c, async (s) => [await readLocations(s), await getBackupKeep(s, settings.keep)] as const);
    const { files, encryption, lastRun, notice, overdue } = await health(c);
    return c.json({
      files,
      // "on", "off", or "broken": a passphrase was set, and this server can't open it (no backups are made).
      encryption,
      schedule: settings.time
        ? {
            time: `${String(settings.time.h).padStart(2, "0")}:${String(settings.time.m).padStart(2, "0")}`,
            keep,
            next: nextBackupRun(settings.time),
          }
        : null,
      // How the last nightly backup went, and whether the newest one is older than 36 hours.
      lastRun,
      overdue,
      notice,
      // The nightly copy of the whole server: when, and made or not. No names or paths (it holds every business).
      serverCopy: readServerCopyStatus(env.dir),
      locations: locations.map(publicLocation),
      types: LOCATION_TYPES,
      // The parts a backup can be made of, each with the parts it brings along.
      parts: PARTS.map((id) => ({ id, needs: PART_NEEDS[id] })),
      sealKey: !!sealer,
    });
  });

  /** The one line the You screen shows: whether anything about backups needs looking at. Owners and admins only. */
  app.get("/backups/health", async (c) => {
    if (!ok(c)) return h.refuse(c);
    return c.json({ notice: (await health(c)).notice });
  });

  app.post("/backups", async (c) => {
    if (!ok(c)) return h.refuse(c);
    // No body: everything. `parts`: only those, with what they need (the answer's `parts` says what the file holds).
    const input = (c.req.header("content-type") ?? "").includes("json") ? await h.body<{ parts?: unknown }>(c) : {};
    const parts = cleanParts(input.parts);
    return oneAtATime(c, async () => c.json(await makeBackup(env, cid(c), "manual", new Date(), parts), 201));
  });

  app.get("/backups/files/:name", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    const name = checkName(c.req.param("name"));
    const bytes = readBackupFile(env.dir, cid(c), name);
    await h.log(c, "backup.downloaded", { file: name });
    return download(c, name, bytes);
  });
  app.delete("/backups/files/:name", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    deleteBackupFile(env.dir, cid(c), c.req.param("name"));
    await h.log(c, "backup.deleted", { file: c.req.param("name") });
    return c.json({ ok: true });
  });

  app.post("/backups/files/:name/compare", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const name = checkName(c.req.param("name"));
    const input = await h.body<{ passphrase?: unknown }>(c);
    return oneAtATime(c, async () =>
      compare(c, await openBackup(env, cid(c), readBackupFile(env.dir, cid(c), name), String(input.passphrase ?? "")), name),
    );
  });

  /** A backup file from the person's computer: raw body, passphrase (if any) in X-Passphrase, URL-encoded. */
  app.put("/backups/upload", async (c) => {
    if (!ok(c)) return h.refuse(c);
    return oneAtATime(c, async () => {
      const bytes = Buffer.from(await c.req.arrayBuffer());
      if (!bytes.length) throw new InputError("Choose the backup file first.", "file");
      if (bytes.length > BACKUP_UPLOAD_MAX) throw new InputError("That file is too large.", "file");
      let typed = "";
      try {
        typed = decodeURIComponent(c.req.header("x-passphrase") ?? "");
      } catch {
        /* ignore a malformed header */
      }
      return compare(c, await openBackup(env, cid(c), bytes, typed), "uploaded file");
    });
  });

  /**
   * Chooses which parts of the opened backup to restore, and compares again. A part brings along what it needs; every
   * part the file holds (or none named) is the whole file. Nothing is changed here: the restore itself asks the password.
   */
  app.post("/backups/restore/parts", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const input = await h.body<{ id?: unknown; parts?: unknown }>(c);
    const id = String(input.id ?? "");
    const s = staged.get(id);
    if (!s || s.companyId !== cid(c) || Date.now() - s.at > STAGE_MS)
      return c.json({ error: "That comparison has expired. Open the backup again." }, 410);
    const asked = cleanParts(input.parts);
    const inFile = s.bundle.meta.parts ?? null;
    if (asked && inFile && asked.some((p) => !inFile.includes(p)))
      throw new InputError("This backup does not hold that part. Choose from the parts it has.", "parts");
    return oneAtATime(c, async () => {
      s.parts = asked && inFile && inFile.every((p) => asked.includes(p)) ? null : asked;
      return review(c, id, s);
    });
  });

  app.post("/backups/restore", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const input = await h.body<RestoreOptions & { id?: unknown; passphrase?: unknown }>(c);
    const s = staged.get(String(input.id ?? ""));
    if (!s || s.companyId !== cid(c) || Date.now() - s.at > STAGE_MS)
      return c.json({ error: "That comparison has expired. Open the backup again." }, 410);
    const again = h.passwordAgain(c);
    if (again) return again;
    const typed = String(input.passphrase ?? "");
    // Asked before the comparison is given up, so a forgotten passphrase costs no second upload.
    if ((await run(c, (scope) => encryptionState(scope, sealer))) === "broken" && typed.length < 8)
      return c.json({ error: "Type the passphrase to encrypt the safety copy with (at least 8 characters).", field: "passphrase" }, 400);
    return oneAtATime(c, async () => {
      staged.delete(String(input.id));
      const ctx = h.changeContext(c);
      const result = await restoreBackup(
        env,
        cid(c),
        // Only the parts that were chosen and compared; the rest of the file is not read for this restore.
        narrowBundle(s.bundle, s.parts),
        { mode: input.mode, defaultChoice: input.defaultChoice, choices: input.choices },
        ctx,
        typed,
      );
      await h.log(c, "backup.restored", {
        from: s.name,
        mode: input.mode ?? null,
        batchId: ctx.batchId,
        ...(s.parts ? { parts: s.parts.join(",") } : {}),
      });
      return c.json({ ...result, from: s.name, parts: s.parts });
    });
  });

  /** How many nightly backups this business keeps on the server. Fewer takes effect with the next backup. */
  app.put("/backups/keep", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const input = await h.body<{ keep?: unknown }>(c);
    return c.json({ keep: await run(c, (s) => setBackupKeep(s, input.keep)) });
  });

  app.put("/backups/encryption", async (c) => {
    if (!ok(c)) return h.refuse(c);
    // Backups readable with a passphrase of one's choosing: the password again, as for downloading one.
    const again = h.passwordAgain(c);
    if (again) return again;
    const input = await h.body<{ passphrase?: unknown; again?: unknown }>(c);
    await run(c, (s) => setPassphrase(s, sealer, input));
    await h.log(c, "backup.encryption_changed");
    return c.json({ encryption: "on" });
  });
  app.delete("/backups/encryption", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    await h.log(c, "backup.encryption_removed");
    await run(c, clearPassphrase);
    return c.json({ encryption: "off" });
  });

  app.post("/backups/locations", async (c) => {
    if (!ok(c)) return h.refuse(c);
    // A place to send backups to: the password again. Never the address's password or key in the log.
    const again = h.passwordAgain(c);
    if (again) return again;
    const input = await h.body<LocationInput>(c);
    const saved = await run(c, (s) => saveLocation(s, sealer, input));
    await h.log(c, "backup.location_saved", { location: saved.id, type: saved.type, privateAddressAllowed: !!input.allowPrivate });
    return c.json(saved);
  });
  /** Tries the form's settings (with the stored password when it is left blank) without saving them. */
  app.post("/backups/locations/test", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const input = await h.body<LocationInput>(c);
    const old = input.id ? await run(c, (s) => locationById(s, String(input.id))) : null;
    const l = locationFromInput(sealer, cid(c), input, old);
    return c.json(await testProvider(providerFor(sealer, cid(c), l)));
  });
  app.delete("/backups/locations/:id", async (c) => {
    if (!ok(c)) return h.refuse(c);
    await h.log(c, "backup.location_removed", { location: c.req.param("id") });
    await run(c, (s) => removeLocation(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  const provider = async (c: Context<Env>) => providerFor(sealer, cid(c), await run(c, (s) => locationById(s, c.req.param("id")!)));
  app.get("/backups/locations/:id/files", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const files = (await (await provider(c)).list()).filter((f) => NAME_RE.test(f.name)).sort((a, b) => b.name.localeCompare(a.name));
    return c.json(files.map((f) => ({ ...f, encrypted: f.name.endsWith(".enc") })));
  });
  /** Copies a backup that is on this server to the location now. */
  app.post("/backups/locations/:id/copy", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    const input = await h.body<{ file?: unknown }>(c);
    const name = checkName(input.file);
    await (await provider(c)).put(name, readBackupFile(env.dir, cid(c), name));
    await h.log(c, "backup.copied_out", { file: name, location: c.req.param("id") });
    return c.json({ ok: true });
  });
  /** Opens a backup kept at the location and compares it with what is here. */
  app.post("/backups/locations/:id/compare", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const input = await h.body<{ file?: unknown; passphrase?: unknown }>(c);
    const name = checkName(input.file);
    return oneAtATime(c, async () =>
      compare(c, await openBackup(env, cid(c), await (await provider(c)).get(name), String(input.passphrase ?? "")), name),
    );
  });
  /** Keeps a copy of a file from the location on this server. */
  app.post("/backups/locations/:id/fetch", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const input = await h.body<{ file?: unknown }>(c);
    const name = checkName(input.file);
    return c.json(saveFetchedFile(env.dir, cid(c), name, await (await provider(c)).get(name)));
  });
  app.get("/backups/locations/:id/files/:name", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    const name = checkName(c.req.param("name"));
    const bytes = await (await provider(c)).get(name);
    await h.log(c, "backup.downloaded", { file: name, location: c.req.param("id") });
    return download(c, name, bytes);
  });
  app.delete("/backups/locations/:id/files/:name", async (c) => {
    if (!ok(c)) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    await (await provider(c)).del(checkName(c.req.param("name")));
    await h.log(c, "backup.deleted", { file: c.req.param("name"), location: c.req.param("id") });
    return c.json({ ok: true });
  });
}
