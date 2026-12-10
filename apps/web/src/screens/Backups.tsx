import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Actions, Body, Button, ButtonLink, Line, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError, downloadWithPassword } from "../api.ts";
import { shortDate } from "../format.ts";

/**
 * Account > Backups (owners and admins): make and download backups, keep
 * them encrypted, copy them to other places, and restore one whole or item
 * by item after comparing it with what is here.
 */
interface BackupFile {
  name: string;
  kind: "auto" | "manual" | "pre-restore";
  encrypted: boolean;
  size: number;
  at: number;
}
type LocationType = "s3" | "webdav" | "azure";
interface Location {
  id: string;
  name: string;
  type: LocationType;
  hasSecret: boolean;
  auto: boolean;
  keep: number;
  allowPrivate: boolean;
  cfg: {
    endpoint?: string;
    region?: string;
    bucket?: string;
    prefix?: string;
    accessKey?: string;
    url?: string;
    username?: string;
    pathStyle?: boolean;
  };
  last: { at: number; ok: boolean; error: string; file: string } | null;
}
interface Overview {
  files: BackupFile[];
  encryption: boolean;
  schedule: { time: string; keep: number; next: number } | null;
  locations: Location[];
  types: Record<LocationType, string>;
  sealKey: boolean;
}
type Kind = "site" | "station" | "vendor" | "group" | "ingredient" | "recipe" | "menu" | "location" | "stock" | "staff" | "setting";
interface Comparison {
  id: string;
  name: string;
  info: { createdAt: number; company: string; sameBusiness: boolean };
  identical: number;
  conflicts: { id: string; kind: Kind; name: string; diff: string }[];
  onlyBackup: Partial<Record<Kind, number>>;
  onlyHere: Partial<Record<Kind, number>>;
  newPictures: number;
  notes: string[];
  labels: Record<Kind, string>;
}
interface Restored {
  mode: "merge" | "replace";
  added: Partial<Record<Kind, number>>;
  replaced: Partial<Record<Kind, number>>;
  removed: Partial<Record<Kind, number>>;
  kept: number;
  pictures: number;
  events: number;
  skipped: string[];
  batchId: string;
  safetyCopy: string;
  from: string;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const when = (ms: number) =>
  `${shortDate(ms)}, ${new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(ms))}`;
const KIND: Record<BackupFile["kind"], string> = { auto: "Nightly", manual: "Made by hand", "pre-restore": "Safety copy before a restore" };
const ONE: Record<Kind, string> = {
  site: "site",
  station: "kitchen station",
  vendor: "vendor",
  group: "ingredient group",
  ingredient: "ingredient",
  recipe: "recipe",
  menu: "menu item",
  location: "stock location",
  stock: "tracked stock item",
  staff: "staff member",
  setting: "setting",
};
const counts = (m: Partial<Record<Kind, number>>, labels: Record<Kind, string>) =>
  Object.entries(m)
    .map(([k, n]) => `${n} ${n === 1 ? ONE[k as Kind] : labels[k as Kind].toLowerCase()}`)
    .join(", ");

async function sendBackup(file: File, passphrase: string): Promise<Comparison> {
  let res: Response;
  try {
    res = await fetch("/api/kitchen/backups/upload", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/octet-stream", ...(passphrase ? { "x-passphrase": encodeURIComponent(passphrase) } : {}) },
      body: file,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => ({}))) as Comparison & { error?: string; field?: string };
  if (!res.ok)
    throw new ApiError(
      res.status,
      data.error ?? (res.status === 413 ? "That file is too large (256 MB at most)." : "The file couldn't be opened. Try again."),
      data.field ?? null,
    );
  return data;
}

export function BackupScreen({ go }: { go: (path: string) => void }) {
  const [o, setO] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [typed, setTyped] = useState("");
  const [askPass, setAskPass] = useState<string | null>(null);
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const load = () => api<Overview>("/kitchen/backups").then(setO, (e) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, []);

  async function act(what: string, fn: () => Promise<void>) {
    setBusy(what);
    setError(null);
    setStatus(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.field === "passphrase") setAskPass(what);
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  const make = () =>
    act("make", async () => {
      const r = await api<BackupFile & { copies: { name: string; ok: boolean; error: string }[] }>("/kitchen/backups", { method: "POST" });
      const failed = r.copies.filter((c) => !c.ok);
      setStatus(
        `Backup ${r.name} is ready.${r.copies.length ? ` Copied to ${r.copies.length - failed.length} of ${r.copies.length} locations.` : ""}${failed.map((f) => ` ${f.name}: ${f.error}`).join("")}`,
      );
      await load();
    });
  const compareFile = (name: string) =>
    act(name, async () =>
      setCmp(
        await api<Comparison>(`/kitchen/backups/files/${encodeURIComponent(name)}/compare`, {
          method: "POST",
          body: { passphrase: typed },
        }),
      ),
    );
  const compareUpload = () =>
    act("upload", async () => {
      if (!file) throw new Error("Choose the backup file first.");
      setCmp(await sendBackup(file, typed));
    });
  const remove = (name: string) =>
    act(`del-${name}`, async () => {
      await api(`/kitchen/backups/files/${encodeURIComponent(name)}`, { method: "DELETE" });
      setStatus(`${name} was deleted.`);
      await load();
    });
  const encrypt = (e: FormEvent) => {
    e.preventDefault();
    void act("pass", async () => {
      await api("/kitchen/backups/encryption", { method: "PUT", body: { passphrase: pass, again } });
      setPass("");
      setAgain("");
      setStatus("New backups are encrypted from now on. Keep the passphrase somewhere safe: without it they can't be opened.");
      await load();
    });
  };
  const decrypt = () =>
    act("nopass", async () => {
      await api("/kitchen/backups/encryption", { method: "DELETE" });
      setStatus("New backups are no longer encrypted.");
      await load();
    });

  if (cmp)
    return (
      <RestoreReview
        cmp={cmp}
        onDone={() => {
          setCmp(null);
          void load();
        }}
        go={go}
      />
    );
  return (
    <>
      <ScreenHeader kicker="Account" title="Backups" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {status ? <Notice>{status}</Notice> : null}
        {!o ? (
          error ? null : (
            <p>Loading…</p>
          )
        ) : (
          <>
            <p className="fc-lead">
              A backup holds this business's price list, recipes with their pictures, menu, stock, staff and settings. Passwords for other
              services and sign-in accounts are not in it.
            </p>
            <p className="fc-muted">
              {o.schedule
                ? `A backup is made every night at ${o.schedule.time} (next: ${when(o.schedule.next)}); the last ${o.schedule.keep} are kept.`
                : "Nightly backups are off on this server (BACKUP_TIME=off)."}
            </p>
            <Actions>
              <Button onClick={() => void make()} disabled={!!busy}>
                {busy === "make" ? "Making the backup…" : "Make a backup now"}
              </Button>
            </Actions>

            <h2 className="fc-h2">On this server</h2>
            {o.files.length ? (
              o.files.map((f) => (
                <div key={f.name} className="fc-invoice-line">
                  <Line label={when(f.at)} sub={`${KIND[f.kind]}${f.encrypted ? ", encrypted" : ""}`} value={size(f.size)} />
                  <p className="fc-links">
                    <a
                      href={`/api/kitchen/backups/files/${encodeURIComponent(f.name)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        void downloadWithPassword(`/api/kitchen/backups/files/${encodeURIComponent(f.name)}`).catch((err) =>
                          setError(errorText(err)),
                        );
                      }}
                    >
                      Download
                    </a>
                    {" · "}
                    <a
                      href="#account/backups"
                      onClick={(e) => {
                        e.preventDefault();
                        void compareFile(f.name);
                      }}
                    >
                      {busy === f.name ? "Opening…" : "Compare and restore"}
                    </a>
                    {" · "}
                    <a
                      href="#account/backups"
                      onClick={(e) => {
                        e.preventDefault();
                        void remove(f.name);
                      }}
                    >
                      Delete
                    </a>
                  </p>
                </div>
              ))
            ) : (
              <p className="fc-muted">No backups here yet.</p>
            )}

            <h2 className="fc-h2">Restore from a file</h2>
            <div className="fc-field">
              <label htmlFor="backup-file">Backup file (.zip or .zip.enc)</label>
              <input
                id="backup-file"
                type="file"
                accept=".zip,.enc,application/zip,application/octet-stream"
                onChange={(e: ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
            {askPass || o.encryption ? (
              <TextField
                label="Passphrase of that backup"
                type="password"
                value={typed}
                onChange={setTyped}
                hint="Only needed when it was encrypted with another passphrase than the one set here."
              />
            ) : null}
            <Actions>
              <Button variant="secondary" onClick={() => void compareUpload()} disabled={!!busy || !file}>
                {busy === "upload" ? "Opening…" : "Compare with what is here"}
              </Button>
            </Actions>

            <h2 className="fc-h2">Encryption</h2>
            {o.encryption ? (
              <>
                <p>
                  New backups are encrypted with your passphrase (AES-256). It is kept sealed on this server, so backups made here open here
                  without typing it.
                </p>
                <Actions>
                  <Button variant="secondary" onClick={() => void decrypt()} disabled={!!busy}>
                    Stop encrypting new backups
                  </Button>
                </Actions>
              </>
            ) : !o.sealKey ? (
              <p className="fc-muted">
                This server has no seal key (FOODCOST_SEAL_KEY), so it can't keep a passphrase. Ask whoever runs the server to set one.
              </p>
            ) : (
              <form onSubmit={encrypt} noValidate>
                <p>
                  Encrypt backups when they leave this server (a download, cloud storage). You need the passphrase to restore one elsewhere.
                </p>
                <TextField
                  label="Passphrase (8 characters or more)"
                  type="password"
                  value={pass}
                  onChange={setPass}
                  autoComplete="new-password"
                />
                <TextField label="Passphrase again" type="password" value={again} onChange={setAgain} autoComplete="new-password" />
                <Actions>
                  <Button type="submit" variant="secondary" disabled={!!busy}>
                    Encrypt new backups
                  </Button>
                </Actions>
              </form>
            )}

            <h2 className="fc-h2">Other places</h2>
            {o.locations.map((l) => (
              <Line
                key={l.id}
                label={<a href={`#account/backups/${l.id}`}>{l.name}</a>}
                sub={`${o.types[l.type]}${l.auto ? ", every new backup is copied here" : ""}`}
                value={l.last ? (l.last.ok ? `Copied ${shortDate(l.last.at)}` : "Last copy failed") : "Not used yet"}
                status={l.last && !l.last.ok ? "bad" : undefined}
              />
            ))}
            <Actions>
              <Button variant="secondary" onClick={() => go("account/backups/new")}>
                Add S3, WebDAV or Azure storage
              </Button>
            </Actions>
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("account")}>
            Back to your account
          </Button>
        </Actions>
      </Body>
    </>
  );
}

function RestoreReview({ cmp, onDone, go }: { cmp: Comparison; onDone: () => void; go: (path: string) => void }) {
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Restored | null>(null);
  const [undone, setUndone] = useState(false);
  const fromBackup = cmp.conflicts.filter((c) => pick[c.id]).length;

  async function restore() {
    setBusy("restore");
    setError(null);
    try {
      const choices = Object.fromEntries(cmp.conflicts.map((c) => [c.id, pick[c.id] ? "backup" : "current"]));
      setDone(await api<Restored>("/kitchen/backups/restore", { method: "POST", body: { id: cmp.id, mode, choices } }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  async function undo() {
    if (!done) return;
    setBusy("undo");
    setError(null);
    try {
      await api(`/kitchen/history/${done.batchId}/undo`, { method: "POST" });
      setUndone(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (done) {
    const changed = [
      counts(done.added, cmp.labels) && `Added ${counts(done.added, cmp.labels)}.`,
      counts(done.replaced, cmp.labels) && `Put back ${counts(done.replaced, cmp.labels)}.`,
      counts(done.removed, cmp.labels) && `Removed ${counts(done.removed, cmp.labels)}.`,
    ].filter(Boolean);
    return (
      <>
        <ScreenHeader kicker="Backups" title={undone ? "Restore undone" : "Restored"} />
        <Body>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {undone ? (
            <Notice>
              The restore was undone: recipes, prices, menu and stock are back as they were. Settings stay as restored; the safety copy{" "}
              {done.safetyCopy} has them.
            </Notice>
          ) : (
            <>
              <Notice>
                {changed.length ? changed.join(" ") : "Nothing needed to change."}
                {done.kept ? ` Kept ${done.kept} as they were here.` : ""}
                {done.pictures ? ` ${done.pictures} pictures came back.` : ""}
              </Notice>
              {done.skipped.map((s) => (
                <p key={s} className="fc-muted">
                  {s}
                </p>
              ))}
              <p className="fc-muted">A safety copy of how things were is kept: {done.safetyCopy}.</p>
            </>
          )}
          <Actions>
            {undone ? null : (
              <Button variant="secondary" onClick={() => void undo()} disabled={!!busy}>
                {busy === "undo" ? "Undoing…" : "Undo this restore"}
              </Button>
            )}
            <Button onClick={onDone}>Back to backups</Button>
          </Actions>
        </Body>
      </>
    );
  }
  const onlyHere = counts(cmp.onlyHere, cmp.labels);
  return (
    <>
      <ScreenHeader kicker="Backups" title="Compare and restore" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <p className="fc-muted">{cmp.name}</p>
        <p className="fc-lead">
          Made {when(cmp.info.createdAt)}
          {cmp.info.sameBusiness ? "" : ` by ${cmp.info.company || "another business"}`}. {cmp.identical} items are the same as here.
        </p>
        {cmp.notes.map((n) => (
          <Notice key={n}>{n}</Notice>
        ))}
        {counts(cmp.onlyBackup, cmp.labels) ? (
          <Line label="Only in the backup" sub="Added back by a restore" value={counts(cmp.onlyBackup, cmp.labels)} />
        ) : null}
        {onlyHere ? <Line label="Only here" sub={mode === "replace" ? "Removed by a full replace" : "Kept"} value={onlyHere} /> : null}
        {cmp.newPictures ? <Line label="Pictures" sub="Only in the backup" value={String(cmp.newPictures)} /> : null}

        <SelectField
          label="How to restore"
          value={mode}
          onChange={setMode}
          options={[
            { value: "merge", label: "Add what is missing, and choose below" },
            { value: "replace", label: "Make everything like the backup" },
          ]}
        />
        {mode === "replace" ? (
          <p className="fc-muted">
            Everything takes the backup's version, and items only here are removed (sites, kitchen stations and staff are never removed).
          </p>
        ) : null}

        {cmp.conflicts.length && mode === "merge" ? (
          <>
            <h2 className="fc-h2">Different here and in the backup</h2>
            <p className="fc-muted">Tick the ones to take from the backup; the others stay as they are here.</p>
            <Actions>
              <Button variant="secondary" onClick={() => setPick(Object.fromEntries(cmp.conflicts.map((c) => [c.id, true])))}>
                Tick all
              </Button>
              <Button variant="secondary" onClick={() => setPick({})}>
                Untick all
              </Button>
            </Actions>
            <ul className="fc-checklist">
              {cmp.conflicts.map((c) => (
                <li key={c.id}>
                  <label>
                    <input type="checkbox" checked={!!pick[c.id]} onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.checked }))} />
                    <span>
                      <strong>{c.name}</strong> <span className="fc-muted">({ONE[c.kind]})</span>
                      <br />
                      <span className="fc-line__sub">{c.diff}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="fc-muted">A safety copy is made first, and you can undo the restore on the next screen or in the history.</p>
        <Actions>
          <Button onClick={() => void restore()} disabled={!!busy}>
            {busy
              ? "Restoring…"
              : mode === "replace"
                ? "Replace with the backup"
                : `Restore${fromBackup ? ` (${fromBackup} from the backup)` : ""}`}
          </Button>
          <Button variant="secondary" onClick={onDone}>
            Cancel
          </Button>
        </Actions>
        <Actions>
          <Button variant="secondary" onClick={() => go("account")}>
            Back to your account
          </Button>
        </Actions>
      </Body>
    </>
  );
}

const FIELDS: Record<LocationType, { key: keyof Location["cfg"]; label: string; hint?: string }[]> = {
  s3: [
    {
      key: "endpoint",
      label: "Endpoint (leave empty for AWS)",
      hint: "For example https://s3.eu-central-003.backblazeb2.com or your MinIO address.",
    },
    { key: "region", label: "Region", hint: "For example eu-west-1; auto for Cloudflare R2." },
    { key: "bucket", label: "Bucket" },
    { key: "prefix", label: "Folder in the bucket (optional)" },
    { key: "accessKey", label: "Access key" },
  ],
  webdav: [
    { key: "url", label: "Folder address", hint: "For Nextcloud: https://cloud.example.com/remote.php/dav/files/<user>/Backups" },
    { key: "username", label: "User name" },
  ],
  azure: [
    {
      key: "url",
      label: "Container address",
      hint: "https://<account>.blob.core.windows.net/<container>; you may paste the whole SAS address.",
    },
    { key: "prefix", label: "Folder in the container (optional)" },
  ],
};
const SECRET: Record<LocationType, string> = {
  s3: "Secret key",
  webdav: "Password (an app password is best)",
  azure: "Access token (SAS)",
};

export function BackupLocationForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [types, setTypes] = useState<Record<LocationType, string> | null>(null);
  const [l, setL] = useState<Location | null>(null);
  const [type, setType] = useState<LocationType>("s3");
  const [name, setName] = useState("");
  const [cfg, setCfg] = useState<Location["cfg"]>({});
  const [secret, setSecret] = useState("");
  const [auto, setAuto] = useState(true);
  const [keep, setKeep] = useState("14");
  const [priv, setPriv] = useState(false);
  const [files, setFiles] = useState<{ name: string; size: number; at: number; encrypted: boolean }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    api<Overview>("/kitchen/backups").then(
      (o) => {
        setTypes(o.types);
        const found = id ? o.locations.find((x) => x.id === id) : null;
        if (id && !found) {
          setError("That location doesn't exist (any more).");
          return;
        }
        if (found) {
          setL(found);
          setType(found.type);
          setName(found.name);
          setCfg(found.cfg);
          setAuto(found.auto);
          setKeep(String(found.keep));
          setPriv(found.allowPrivate);
        }
      },
      (e) => setError(errorText(e)),
    );
  }, [id]);

  const form = () => ({ id: l?.id, name, type, cfg, secret, auto, keep: Number(keep) || 0, allowPrivate: priv });
  async function act(what: string, fn: () => Promise<void>) {
    setBusy(what);
    setError(null);
    setStatus(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  const test = () =>
    act("test", async () => {
      const r = await api<{ files: number }>("/kitchen/backups/locations/test", { method: "POST", body: form() });
      setStatus(`It works: a test file was written, read back and deleted (${r.files} files there).`);
    });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void act("save", async () => {
      const r = await api<Location>("/kitchen/backups/locations", { method: "POST", body: form() });
      setL(r);
      setSecret("");
      setStatus("Saved.");
      if (!id) go(`account/backups/${r.id}`);
    });
  };
  const remove = () =>
    act("remove", async () => {
      await api(`/kitchen/backups/locations/${l!.id}`, { method: "DELETE" });
      go("account/backups");
    });
  const list = () => act("list", async () => setFiles(await api(`/kitchen/backups/locations/${l!.id}/files`)));
  const fetchHere = (f: string) =>
    act(f, async () => {
      await api(`/kitchen/backups/locations/${l!.id}/fetch`, { method: "POST", body: { file: f } });
      setStatus(`${f} is now on this server too; compare and restore it from the backups screen.`);
    });

  return (
    <>
      <ScreenHeader kicker="Backups" title={l ? l.name : "New storage location"} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {status ? <Notice>{status}</Notice> : null}
        {!types ? (
          error ? null : (
            <p>Loading…</p>
          )
        ) : (
          <form onSubmit={save} noValidate>
            <SelectField
              label="Kind"
              value={type}
              onChange={(t) => {
                setType(t);
                setCfg({});
              }}
              options={(Object.keys(types) as LocationType[]).map((t) => ({ value: t, label: types[t] }))}
            />
            <TextField label="Name" value={name} onChange={setName} hint="For you, e.g. “NAS in the office”." />
            {FIELDS[type].map((f) => (
              <TextField
                key={f.key}
                label={f.label}
                value={String(cfg[f.key] ?? "")}
                onChange={(v) => setCfg((c) => ({ ...c, [f.key]: v }))}
                {...(f.hint ? { hint: f.hint } : {})}
              />
            ))}
            <TextField
              label={SECRET[type]}
              type="password"
              value={secret}
              onChange={setSecret}
              autoComplete="new-password"
              hint={
                l?.hasSecret
                  ? "One is saved. Type a new one only to replace it."
                  : "Stored encrypted on this server; never part of a backup."
              }
            />
            <label className="fc-check">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Copy every new backup here
            </label>
            <TextField
              label="Nightly backups to keep there"
              type="number"
              inputMode="numeric"
              value={keep}
              onChange={setKeep}
              hint="0 keeps them all. Backups made by hand are never deleted there."
            />
            <label className="fc-check">
              <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> This server is on my own network (a NAS
              at the restaurant)
            </label>
            <Actions>
              <Button type="submit" disabled={!!busy}>
                {busy === "save" ? "Saving…" : "Save"}
              </Button>
              <Button variant="secondary" onClick={() => void test()} disabled={!!busy}>
                {busy === "test" ? "Testing…" : "Test the connection"}
              </Button>
            </Actions>
          </form>
        )}
        {l ? (
          <>
            <h2 className="fc-h2">Backups there</h2>
            {l.last && !l.last.ok ? (
              <Notice tone="error">
                The last copy ({shortDate(l.last.at)}) failed: {l.last.error}
              </Notice>
            ) : null}
            {files ? (
              files.length ? (
                files.map((f) => (
                  <div key={f.name} className="fc-invoice-line">
                    <Line label={when(f.at || 0)} sub={`${f.name}${f.encrypted ? ", encrypted" : ""}`} value={size(f.size)} />
                    <p className="fc-links">
                      <a
                        href={`/api/kitchen/backups/locations/${l.id}/files/${encodeURIComponent(f.name)}`}
                        onClick={(e) => {
                          e.preventDefault();
                          void downloadWithPassword(`/api/kitchen/backups/locations/${l.id}/files/${encodeURIComponent(f.name)}`).catch(
                            (err) => setError(errorText(err)),
                          );
                        }}
                      >
                        Download
                      </a>
                      {" · "}
                      <a
                        href={`#account/backups/${l.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          void fetchHere(f.name);
                        }}
                      >
                        {busy === f.name ? "Copying…" : "Copy to this server"}
                      </a>
                    </p>
                  </div>
                ))
              ) : (
                <p className="fc-muted">No backups there yet.</p>
              )
            ) : (
              <Actions>
                <Button variant="secondary" onClick={() => void list()} disabled={!!busy}>
                  {busy === "list" ? "Looking…" : "Show the backups there"}
                </Button>
              </Actions>
            )}
            <Actions>
              <Button variant="secondary" onClick={() => void remove()} disabled={!!busy}>
                Remove this location
              </Button>
            </Actions>
            <p className="fc-muted">Removing it here leaves the files there alone.</p>
          </>
        ) : null}
        <Actions>
          <ButtonLink href="#account/backups">Back to backups</ButtonLink>
        </Actions>
      </Body>
    </>
  );
}
