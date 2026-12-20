import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Actions, Body, Button, ButtonLink, Line, Notice, ScreenHeader, SelectField, TextField, textsOf, dateLocale } from "@foodcost/ui";
import { api, ApiError, downloadWithPassword } from "../api.ts";
import { shortDate } from "../format.ts";
import { togglePart, type Part, type PartInfo } from "./backup-parts.ts";
import en from "../locales/en/backups.json";

const t = textsOf("admin", en);

/**
 * Account > Backups (owners and admins): make and download backups, keep
 * them encrypted, copy them to other places, and restore one whole or item
 * by item after comparing it with what is here.
 */
interface BackupFile {
  name: string;
  kind: "auto" | "manual" | "pre-restore" | "part";
  /** For a backup of parts: which. */
  parts?: Part[];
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
interface LastRun {
  at: number;
  ok: boolean;
  file: string;
  error: string;
  copies: { id: string; name: string; ok: boolean }[];
}
interface Overview {
  files: BackupFile[];
  /** "broken": a passphrase was set, and this server can't open it, so no backups are made. */
  encryption: "on" | "off" | "broken";
  schedule: { time: string; keep: number; next: number } | null;
  lastRun: LastRun | null;
  overdue: boolean;
  notice: "broken" | "failed" | "overdue" | "copyFailed" | null;
  /** The nightly copy of the whole server: when, and whether it was made. */
  serverCopy: { at: number; ok: boolean } | null;
  locations: Location[];
  types: Record<LocationType, string>;
  /** The parts a backup can be made of; a server from before parts sends none. */
  parts?: PartInfo[];
  sealKey: boolean;
}
type Kind =
  | "site"
  | "station"
  | "floorZone"
  | "floorTable"
  | "floorWall"
  | "floorItem"
  | "floorMark"
  | "vendor"
  | "group"
  | "ingredient"
  | "recipe"
  | "department"
  | "menu"
  | "screenMenu"
  | "schedule"
  | "screen"
  | "location"
  | "stock"
  | "position"
  | "staff"
  | "setting";
interface Comparison {
  id: string;
  name: string;
  info: { createdAt: number; company: string; sameBusiness: boolean; parts?: Part[] | null };
  identical: number;
  conflicts: { id: string; kind: Kind; name: string; diff: string }[];
  onlyBackup: Partial<Record<Kind, number>>;
  onlyHere: Partial<Record<Kind, number>>;
  newPictures: number;
  notes: string[];
  labels: Record<Kind, string>;
  /** The parts that can be picked from this file, and the ones this comparison is about (null: all of them). */
  choose?: PartInfo[];
  chosen?: Part[] | null;
  /** The saved passphrase can't be opened: the safety copy of a restore needs one typed for it. */
  needsPassphrase?: boolean;
}
interface Restored {
  mode: "merge" | "replace";
  added: Partial<Record<Kind, number>>;
  replaced: Partial<Record<Kind, number>>;
  removed: Partial<Record<Kind, number>>;
  kept: number;
  pictures: number;
  events: number;
  /** Planned production that was gone and is back; older servers send none. */
  plans?: number;
  papers?: number;
  quotes?: number;
  books?: number;
  guests?: number;
  skipped: string[];
  batchId: string;
  safetyCopy: string;
  from: string;
  /** The parts that were restored, when not all the file holds. */
  parts?: Part[] | null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : t("backups.somethingWentWrong"));
const size = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const when = (ms: number) =>
  `${shortDate(ms)}, ${new Intl.DateTimeFormat(dateLocale(), { hour: "2-digit", minute: "2-digit" }).format(new Date(ms))}`;
const KIND = (): Record<BackupFile["kind"], string> => ({
  auto: t("backups.nightly"),
  manual: t("backups.madeByHand"),
  "pre-restore": t("backups.safetyCopyBeforeARestore"),
  part: t("backups.madeByHand"),
});
const PART = (): Record<Part, string> => ({
  inventory: t("backups.partInventory"),
  stock: t("backups.partStock"),
  recipes: t("backups.partRecipes"),
  menu: t("backups.partMenu"),
  production: t("backups.partProduction"),
  shifts: t("backups.partShifts"),
  tasks: t("backups.partTasks"),
  books: t("backups.partBooks"),
  loyalty: t("backups.partLoyalty"),
});
const partNames = (parts: Part[]) => parts.map((p) => PART()[p] ?? p).join(", ");
/** What a file on the list is: nightly, by hand, and for a backup of parts which ones. */
const fileKind = (f: BackupFile) =>
  f.kind === "part" && f.parts?.length ? t("backups.onlyParts", { parts: partNames(f.parts) }) : KIND()[f.kind];
const ONE = (): Record<Kind, string> => ({
  site: "site",
  station: t("backups.kitchenStation"),
  floorZone: t("backups.floorZone"),
  floorTable: t("backups.floorTable"),
  floorWall: t("backups.floorWall"),
  floorItem: t("backups.floorItem"),
  floorMark: t("backups.floorMark"),
  vendor: "vendor",
  group: t("backups.ingredientGroup"),
  ingredient: "ingredient",
  recipe: "recipe",
  department: t("backups.tillDepartment"),
  menu: t("backups.menuItem"),
  screenMenu: t("backups.screenMenu"),
  schedule: t("backups.menuSchedule"),
  screen: t("backups.screen"),
  position: t("backups.position"),
  location: t("backups.stockLocation"),
  stock: t("backups.trackedStockItem"),
  staff: t("backups.staffMember"),
  setting: "setting",
});
const counts = (m: Partial<Record<Kind, number>>, labels: Record<Kind, string>) =>
  Object.entries(m)
    .map(([k, n]) => `${n} ${n === 1 ? ONE()[k as Kind] : labels[k as Kind].toLowerCase()}`)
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
    throw new ApiError(0, t("backups.canTReachTheServerCheck"));
  }
  const data = (await res.json().catch(() => ({}))) as Comparison & { error?: string; field?: string };
  if (!res.ok)
    throw new ApiError(
      res.status,
      data.error ?? (res.status === 413 ? t("backups.thatFileIsTooLarge256") : t("backups.theFileCouldnTBeOpened")),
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
  const [keep, setKeep] = useState("");
  const [choosing, setChoosing] = useState(false);
  const [parts, setParts] = useState<Part[]>([]);
  const load = () =>
    api<Overview>("/kitchen/backups").then(
      (overview) => {
        setO(overview);
        if (overview.schedule) setKeep(String(overview.schedule.keep));
      },
      (e) => setError(errorText(e)),
    );
  async function saveKeep(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    if (!/^\d+$/.test(keep.trim())) return setError(t("backups.enterHowManyNightlyBackupsTo"));
    setBusy("keep");
    try {
      const saved = await api<{ keep: number }>("/kitchen/backups/keep", { method: "PUT", body: { keep: Number(keep) } });
      setStatus(t("backups.nightlyBackupsKept", { count: saved.keep }));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }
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
  const make = (only?: Part[]) =>
    act(only ? "parts" : "make", async () => {
      const r = await api<BackupFile & { copies: { name: string; ok: boolean; error: string }[] }>("/kitchen/backups", {
        method: "POST",
        ...(only ? { body: { parts: only } } : {}),
      });
      const failed = r.copies.filter((c) => !c.ok);
      if (only) {
        setChoosing(false);
        setParts([]);
      }
      setStatus(
        [
          r.parts?.length
            ? t("backups.backupOfPartsIsReady", { name: r.name, parts: partNames(r.parts) })
            : t("backups.backupIsReady", { name: r.name }),
          r.copies.length ? t("backups.copiedToOfLocations", { value: r.copies.length - failed.length, length: r.copies.length }) : "",
          ...failed.map((f) => `${f.name}: ${f.error}`),
        ]
          .filter(Boolean)
          .join(" "),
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
      if (!file) throw new Error(t("backups.chooseTheBackupFileFirst"));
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
      <ScreenHeader kicker={t("backups.account")} title={t("backups.backups")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {status ? <Notice toast>{status}</Notice> : null}
        {!o ? (
          error ? null : (
            <p>{t("backups.loading")}</p>
          )
        ) : (
          <>
            <Trouble o={o} />
            <p className="fc-lead">{t("backups.aBackupHoldsThisBusinessS")}</p>
            <p className="fc-muted">
              {o.schedule
                ? t("backups.aBackupIsMadeEveryNight", { time: o.schedule.time, next: when(o.schedule.next), keep: o.schedule.keep })
                : t("backups.nightlyBackupsAreOffOnThis")}
            </p>
            <Actions>
              <Button onClick={() => void make()} disabled={!!busy}>
                {busy === "make" ? t("backups.makingTheBackup") : t("backups.makeABackupNow")}
              </Button>
              {o.parts?.length && !choosing ? (
                <Button variant="secondary" onClick={() => setChoosing(true)} disabled={!!busy}>
                  {t("backups.backUpOnlyParts")}
                </Button>
              ) : null}
            </Actions>
            {o.parts?.length && choosing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void make(parts);
                }}
                noValidate
              >
                <fieldset>
                  <legend>{t("backups.whichParts")}</legend>
                  <p className="fc-muted">{t("backups.partsHint")}</p>
                  {o.parts.map((p) => (
                    <label key={p.id} className="fc-check">
                      <input
                        type="checkbox"
                        checked={parts.includes(p.id)}
                        onChange={(e) => setParts(togglePart(o.parts!, parts, p.id, e.target.checked))}
                      />{" "}
                      {PART()[p.id] ?? p.id}
                    </label>
                  ))}
                </fieldset>
                <p className="fc-muted">{t("backups.partsAlways")}</p>
                <Actions>
                  <Button type="submit" disabled={!!busy || !parts.length}>
                    {busy === "parts" ? t("backups.makingTheBackup") : t("backups.makeBackupOfParts")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setChoosing(false);
                      setParts([]);
                    }}
                    disabled={!!busy}
                  >
                    {t("backups.cancel")}
                  </Button>
                </Actions>
              </form>
            ) : null}
            {o.serverCopy ? (
              <p className="fc-muted">
                {o.serverCopy.ok
                  ? t("backups.wholeServerCopyMade", { when: when(o.serverCopy.at) })
                  : t("backups.wholeServerCopyFailed", { when: when(o.serverCopy.at) })}
              </p>
            ) : null}
            {o.schedule ? (
              <form onSubmit={saveKeep} noValidate>
                <TextField
                  label={t("backups.nightlyBackupsToKeepOnThis")}
                  value={keep}
                  onChange={setKeep}
                  inputMode="numeric"
                  hint={t("backups.theOldestGoWhenANew")}
                />
                <Actions>
                  <Button type="submit" variant="secondary" disabled={!!busy || keep.trim() === String(o.schedule.keep)}>
                    {busy === "keep" ? t("backups.saving") : t("backups.saveTheNumber")}
                  </Button>
                </Actions>
              </form>
            ) : null}

            <h2 className="fc-h2">{t("backups.onThisServer")}</h2>
            {o.files.length ? (
              o.files.map((f) => (
                <div key={f.name} className="fc-invoice-line">
                  <Line
                    label={when(f.at)}
                    sub={f.encrypted ? t("backups.encrypted", { what: fileKind(f) }) : fileKind(f)}
                    value={size(f.size)}
                  />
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
                      {t("backups.download")}
                    </a>
                    {" · "}
                    <a
                      href="#backups"
                      onClick={(e) => {
                        e.preventDefault();
                        void compareFile(f.name);
                      }}
                    >
                      {busy === f.name ? t("backups.opening") : t("backups.compareAndRestore")}
                    </a>
                    {" · "}
                    <a
                      href="#backups"
                      onClick={(e) => {
                        e.preventDefault();
                        void remove(f.name);
                      }}
                    >
                      {t("backups.delete")}
                    </a>
                  </p>
                </div>
              ))
            ) : (
              <p className="fc-muted">{t("backups.noBackupsHereYet")}</p>
            )}

            <h2 className="fc-h2">{t("backups.restoreFromAFile")}</h2>
            <div className="fc-field">
              <label htmlFor="backup-file">{t("backups.backupFileZipOrZipEnc")}</label>
              <input
                id="backup-file"
                type="file"
                accept=".zip,.enc,application/zip,application/octet-stream"
                onChange={(e: ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)}
              />
            </div>
            {askPass || o.encryption !== "off" ? (
              <TextField
                label={t("backups.passphraseOfThatBackup")}
                type="password"
                value={typed}
                onChange={setTyped}
                hint={t("backups.onlyNeededWhenItWasEncrypted")}
              />
            ) : null}
            <Actions>
              <Button variant="secondary" onClick={() => void compareUpload()} disabled={!!busy || !file}>
                {busy === "upload" ? t("backups.opening") : t("backups.compareWithWhatIsHere")}
              </Button>
            </Actions>

            <h2 className="fc-h2">{t("backups.encryption")}</h2>
            {o.encryption === "on" ? (
              <>
                <p>{t("backups.newBackupsAreEncryptedWithYour")}</p>
                <Actions>
                  <Button variant="secondary" onClick={() => void decrypt()} disabled={!!busy}>
                    {t("backups.stopEncryptingNewBackups")}
                  </Button>
                </Actions>
              </>
            ) : o.encryption === "broken" ? (
              <>
                <p>{t("backups.aPassphraseWasSetButThis")}</p>
                <p>{o.sealKey ? t("backups.twoWaysOut") : t("backups.twoWaysOutWithoutAKey")}</p>
                {o.sealKey ? (
                  <form onSubmit={encrypt} noValidate>
                    <p>{t("backups.setThePassphraseAgainHere")}</p>
                    <TextField
                      label={t("backups.passphrase8CharactersOrMore")}
                      type="password"
                      value={pass}
                      onChange={setPass}
                      autoComplete="new-password"
                    />
                    <TextField
                      label={t("backups.passphraseAgain")}
                      type="password"
                      value={again}
                      onChange={setAgain}
                      autoComplete="new-password"
                    />
                    <Actions>
                      <Button type="submit" variant="secondary" disabled={!!busy}>
                        {t("backups.setThePassphraseAgain")}
                      </Button>
                    </Actions>
                  </form>
                ) : null}
                <Actions>
                  <Button variant="secondary" onClick={() => void decrypt()} disabled={!!busy}>
                    {t("backups.stopEncryptingNewBackups")}
                  </Button>
                </Actions>
              </>
            ) : !o.sealKey ? (
              <p className="fc-muted">{t("backups.thisServerHasNoSealKey")}</p>
            ) : (
              <form onSubmit={encrypt} noValidate>
                <p>{t("backups.encryptBackupsWhenTheyLeaveThis")}</p>
                <TextField
                  label={t("backups.passphrase8CharactersOrMore")}
                  type="password"
                  value={pass}
                  onChange={setPass}
                  autoComplete="new-password"
                />
                <TextField
                  label={t("backups.passphraseAgain")}
                  type="password"
                  value={again}
                  onChange={setAgain}
                  autoComplete="new-password"
                />
                <Actions>
                  <Button type="submit" variant="secondary" disabled={!!busy}>
                    {t("backups.encryptNewBackups")}
                  </Button>
                </Actions>
              </form>
            )}

            <h2 className="fc-h2">{t("backups.otherPlaces")}</h2>
            {o.locations.map((l) => (
              <Line
                key={l.id}
                label={<a href={`#backups/${l.id}`}>{l.name}</a>}
                sub={l.auto ? t("backups.everyNewBackupIsCopiedHere", { type: o.types[l.type] }) : o.types[l.type]}
                value={
                  l.last
                    ? l.last.ok
                      ? t("backups.copied", { at: shortDate(l.last.at) })
                      : t("backups.lastCopyFailed")
                    : t("backups.notUsedYet")
                }
                status={l.last && !l.last.ok ? "bad" : undefined}
              />
            ))}
            <Actions>
              <Button variant="secondary" onClick={() => go("backups/new")}>
                {t("backups.addS3WebdavOrAzureStorage")}
              </Button>
            </Actions>
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("backups.backToYourAccount")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** What needs looking at, at the top of the screen: said plainly, with what to do. Nothing when all is well. */
function Trouble({ o }: { o: Overview }) {
  if (!o.notice) return null;
  const newest = o.files.find((f) => f.kind === "auto");
  const text =
    o.notice === "broken"
      ? t("backups.noBackupsAreBeingMade")
      : o.notice === "failed"
        ? t("backups.theLastNightlyBackupFailed", { when: when(o.lastRun!.at), error: o.lastRun!.error })
        : o.notice === "overdue"
          ? newest
            ? t("backups.noNightlyBackupFor36Hours", { when: when(newest.at) })
            : t("backups.noNightlyBackupFor36HoursNoneHere")
          : t("backups.theLastBackupDidNotReach", {
              places: o
                .lastRun!.copies.filter((c) => !c.ok)
                .map((c) => c.name)
                .join(", "),
            });
  return <Notice tone="error">{text}</Notice>;
}

function RestoreReview({ cmp: opened, onDone, go }: { cmp: Comparison; onDone: () => void; go: (path: string) => void }) {
  // The comparison on the screen: the one the file was opened with, until other parts are compared.
  const [cmp, setCmp] = useState(opened);
  const choose = cmp.choose ?? [];
  const compared = cmp.chosen ?? choose.map((p) => p.id);
  const [parts, setParts] = useState<Part[]>(compared);
  const partsChanged = parts.join() !== compared.join();
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Restored | null>(null);
  const [undone, setUndone] = useState(false);
  const [safetyPass, setSafetyPass] = useState("");
  const passMissing = !!cmp.needsPassphrase && safetyPass.length < 8;
  const fromBackup = cmp.conflicts.filter((c) => pick[c.id]).length;

  async function restore() {
    setBusy("restore");
    setError(null);
    try {
      const choices = Object.fromEntries(cmp.conflicts.map((c) => [c.id, pick[c.id] ? "backup" : "current"]));
      setDone(
        await api<Restored>("/kitchen/backups/restore", {
          method: "POST",
          body: { id: cmp.id, mode, choices, ...(cmp.needsPassphrase ? { passphrase: safetyPass } : {}) },
        }),
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  /** Compares again for the ticked parts; the restore then takes exactly those. */
  async function compareParts() {
    setBusy("parts");
    setError(null);
    try {
      const next = await api<Comparison>("/kitchen/backups/restore/parts", { method: "POST", body: { id: cmp.id, parts } });
      setCmp(next);
      setParts(next.chosen ?? (next.choose ?? []).map((p) => p.id));
      setPick({});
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
      counts(done.added, cmp.labels) && t("backups.added", { added: counts(done.added, cmp.labels) }),
      counts(done.replaced, cmp.labels) && t("backups.putBack", { replaced: counts(done.replaced, cmp.labels) }),
      counts(done.removed, cmp.labels) && t("backups.removed", { removed: counts(done.removed, cmp.labels) }),
    ].filter(Boolean);
    return (
      <>
        <ScreenHeader kicker={t("backups.backups")} title={undone ? t("backups.restoreUndone") : t("backups.restored")} />
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          {undone ? (
            <Notice toast>{t("backups.theRestoreWasUndoneRecipesPrices", { safetyCopy: done.safetyCopy })}</Notice>
          ) : (
            <>
              <Notice>
                {[
                  changed.length ? changed.join(" ") : t("backups.nothingNeededToChange"),
                  done.kept ? t("backups.keptAsTheyWereHere", { kept: done.kept }) : "",
                  done.pictures ? t("backups.picturesCameBack", { pictures: done.pictures }) : "",
                  done.papers ? t("backups.papersCameBack", { count: done.papers }) : "",
                  done.quotes ? t("backups.quotesCameBack", { count: done.quotes }) : "",
                  done.books ? t("backups.booksCameBack", { count: done.books }) : "",
                  done.guests ? t("backups.guestsCameBack", { count: done.guests }) : "",
                  done.plans ? t("backups.plansCameBack", { count: done.plans }) : "",
                  done.parts?.length ? t("backups.onlyThesePartsRestored", { parts: partNames(done.parts) }) : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              </Notice>
              {done.skipped.map((s) => (
                <p key={s} className="fc-muted">
                  {s}
                </p>
              ))}
              <p className="fc-muted">{t("backups.aSafetyCopyOfHowThings", { safetyCopy: done.safetyCopy })}</p>
            </>
          )}
          <Actions>
            {undone ? null : (
              <Button variant="secondary" onClick={() => void undo()} disabled={!!busy}>
                {busy === "undo" ? t("backups.undoing") : t("backups.undoThisRestore")}
              </Button>
            )}
            <Button onClick={onDone}>{t("backups.backToBackups")}</Button>
          </Actions>
        </Body>
      </>
    );
  }
  const onlyHere = counts(cmp.onlyHere, cmp.labels);
  return (
    <>
      <ScreenHeader kicker={t("backups.backups")} title={t("backups.compareAndRestore")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <p className="fc-muted">{cmp.name}</p>
        <p className="fc-lead">
          {cmp.info.sameBusiness
            ? t("backups.madeSame", { createdAt: when(cmp.info.createdAt), identical: cmp.identical })
            : cmp.info.company
              ? t("backups.madeBySame", { createdAt: when(cmp.info.createdAt), company: cmp.info.company, identical: cmp.identical })
              : t("backups.madeByAnotherSame", { createdAt: when(cmp.info.createdAt), identical: cmp.identical })}
        </p>
        {cmp.info.parts?.length ? <Notice>{t("backups.holdsOnlyParts", { parts: partNames(cmp.info.parts) })}</Notice> : null}
        {cmp.notes.map((n) => (
          <Notice key={n}>{n}</Notice>
        ))}
        {choose.length > 1 ? (
          <>
            <fieldset>
              <legend>{t("backups.whichPartsToRestore")}</legend>
              <p className="fc-muted">{t("backups.restorePartsHint")}</p>
              {choose.map((p) => (
                <label key={p.id} className="fc-check">
                  <input
                    type="checkbox"
                    checked={parts.includes(p.id)}
                    disabled={!!busy}
                    onChange={(e) => setParts(togglePart(choose, parts, p.id, e.target.checked))}
                  />{" "}
                  {PART()[p.id] ?? p.id}
                </label>
              ))}
            </fieldset>
            {partsChanged ? (
              <>
                <p className="fc-muted">{t("backups.compareTickedFirst")}</p>
                <Actions>
                  <Button onClick={() => void compareParts()} disabled={!!busy || !parts.length}>
                    {busy === "parts" ? t("backups.comparing") : t("backups.compareTheseParts")}
                  </Button>
                </Actions>
              </>
            ) : null}
          </>
        ) : null}
        {counts(cmp.onlyBackup, cmp.labels) ? (
          <Line label={t("backups.onlyInTheBackup")} sub={t("backups.addedBackByARestore")} value={counts(cmp.onlyBackup, cmp.labels)} />
        ) : null}
        {onlyHere ? (
          <Line
            label={t("backups.onlyHere")}
            sub={mode === "replace" ? t("backups.removedByAFullReplace") : t("backups.kept")}
            value={onlyHere}
          />
        ) : null}
        {cmp.newPictures ? <Line label={t("backups.pictures")} sub={t("backups.onlyInTheBackup")} value={String(cmp.newPictures)} /> : null}

        <SelectField
          label={t("backups.howToRestore")}
          value={mode}
          onChange={setMode}
          options={[
            { value: "merge", label: t("backups.addWhatIsMissingAndChoose") },
            { value: "replace", label: t("backups.makeEverythingLikeTheBackup") },
          ]}
        />
        {mode === "replace" ? <p className="fc-muted">{t("backups.everythingTakesTheBackupSVersion")}</p> : null}

        {cmp.conflicts.length && mode === "merge" ? (
          <>
            <h2 className="fc-h2">{t("backups.differentHereAndInTheBackup")}</h2>
            <p className="fc-muted">{t("backups.tickTheOnesToTakeFrom")}</p>
            <Actions>
              <Button variant="secondary" onClick={() => setPick(Object.fromEntries(cmp.conflicts.map((c) => [c.id, true])))}>
                {t("backups.tickAll")}
              </Button>
              <Button variant="secondary" onClick={() => setPick({})}>
                {t("backups.untickAll")}
              </Button>
            </Actions>
            <ul className="fc-checklist">
              {cmp.conflicts.map((c) => (
                <li key={c.id}>
                  <label>
                    <input type="checkbox" checked={!!pick[c.id]} onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.checked }))} />
                    <span>
                      <strong>{c.name}</strong> <span className="fc-muted">({ONE()[c.kind]})</span>
                      <br />
                      <span className="fc-line__sub">{c.diff}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p className="fc-muted">{t("backups.aSafetyCopyIsMadeFirst")}</p>
        {cmp.needsPassphrase ? (
          <TextField
            label={t("backups.passphraseForTheSafetyCopy")}
            type="password"
            value={safetyPass}
            onChange={setSafetyPass}
            hint={t("backups.safetyCopyPassphraseHint")}
          />
        ) : null}
        <Actions>
          <Button onClick={() => void restore()} disabled={!!busy || partsChanged || passMissing}>
            {busy === "restore"
              ? t("backups.restoring")
              : mode === "replace"
                ? t("backups.replaceWithTheBackup")
                : fromBackup
                  ? t("backups.restoreFromTheBackup", { fromBackup })
                  : t("backups.restore")}
          </Button>
          <Button variant="secondary" onClick={onDone}>
            {t("backups.cancel")}
          </Button>
        </Actions>
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("backups.backToYourAccount")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

const FIELDS = (): Record<LocationType, { key: keyof Location["cfg"]; label: string; hint?: string }[]> => ({
  s3: [
    {
      key: "endpoint",
      label: t("backups.endpointLeaveEmptyForAws"),
      hint: t("backups.forExampleHttpsS3EuCentral"),
    },
    { key: "region", label: t("backups.region"), hint: t("backups.forExampleEuWest1Auto") },
    { key: "bucket", label: t("backups.bucket") },
    { key: "prefix", label: t("backups.folderInTheBucketOptional") },
    { key: "accessKey", label: t("backups.accessKey") },
  ],
  webdav: [
    { key: "url", label: t("backups.folderAddress"), hint: t("backups.forNextcloudHttpsCloudExampleCom") },
    { key: "username", label: t("backups.userName") },
  ],
  azure: [
    {
      key: "url",
      label: t("backups.containerAddress"),
      hint: "https://<account>.blob.core.windows.net/<container>; you may paste the whole SAS address.",
    },
    { key: "prefix", label: t("backups.folderInTheContainerOptional") },
  ],
});
const SECRET = (): Record<LocationType, string> => ({
  s3: t("backups.secretKey"),
  webdav: t("backups.passwordAnAppPasswordIsBest"),
  azure: t("backups.accessTokenSas"),
});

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
          setError(t("backups.thatLocationDoesnTExistAny"));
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
      if (!id) go(`backups/${r.id}`);
    });
  };
  const remove = () =>
    act("remove", async () => {
      await api(`/kitchen/backups/locations/${l!.id}`, { method: "DELETE" });
      go("backups");
    });
  const list = () => act("list", async () => setFiles(await api(`/kitchen/backups/locations/${l!.id}/files`)));
  const fetchHere = (f: string) =>
    act(f, async () => {
      await api(`/kitchen/backups/locations/${l!.id}/fetch`, { method: "POST", body: { file: f } });
      setStatus(`${f} is now on this server too; compare and restore it from the backups screen.`);
    });

  return (
    <>
      <ScreenHeader kicker={t("backups.backups")} title={l ? l.name : t("backups.newStorageLocation")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {status ? <Notice toast>{status}</Notice> : null}
        {!types ? (
          error ? null : (
            <p>{t("backups.loading")}</p>
          )
        ) : (
          <form onSubmit={save} noValidate>
            <SelectField
              label={t("backups.kind")}
              value={type}
              onChange={(chosen) => {
                setType(chosen);
                setCfg({});
              }}
              options={(Object.keys(types) as LocationType[]).map((chosen) => ({ value: chosen, label: types[chosen] }))}
            />
            <TextField label={t("backups.name")} value={name} onChange={setName} hint={t("backups.forYouEGNasIn")} />
            {FIELDS()[type].map((f) => (
              <TextField
                key={f.key}
                label={f.label}
                value={String(cfg[f.key] ?? "")}
                onChange={(v) => setCfg((c) => ({ ...c, [f.key]: v }))}
                {...(f.hint ? { hint: f.hint } : {})}
              />
            ))}
            <TextField
              label={SECRET()[type]}
              type="password"
              value={secret}
              onChange={setSecret}
              autoComplete="new-password"
              hint={l?.hasSecret ? t("backups.oneIsSavedTypeANew") : t("backups.storedEncryptedOnThisServerNever")}
            />
            <label className="fc-check">
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> {t("backups.copyEveryNewBackupHere")}
            </label>
            <TextField
              label={t("backups.nightlyBackupsToKeepThere")}
              type="number"
              inputMode="numeric"
              value={keep}
              onChange={setKeep}
              hint={t("backups.0KeepsThemAllBackupsMade")}
            />
            <label className="fc-check">
              <input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> {t("backups.thisServerIsOnMyOwn")}
            </label>
            <Actions>
              <Button type="submit" disabled={!!busy}>
                {busy === "save" ? t("backups.saving") : t("backups.save")}
              </Button>
              <Button variant="secondary" onClick={() => void test()} disabled={!!busy}>
                {busy === "test" ? t("backups.testing") : t("backups.testTheConnection")}
              </Button>
            </Actions>
          </form>
        )}
        {l ? (
          <>
            <h2 className="fc-h2">{t("backups.backupsThere")}</h2>
            {l.last && !l.last.ok ? (
              <Notice tone="error">{t("backups.theLastCopyFailed", { at: shortDate(l.last.at), error: l.last.error })}</Notice>
            ) : null}
            {files ? (
              files.length ? (
                files.map((f) => (
                  <div key={f.name} className="fc-invoice-line">
                    <Line
                      label={when(f.at || 0)}
                      sub={f.encrypted ? t("backups.encrypted", { what: f.name }) : f.name}
                      value={size(f.size)}
                    />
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
                        {t("backups.download")}
                      </a>
                      {" · "}
                      <a
                        href={`#backups/${l.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          void fetchHere(f.name);
                        }}
                      >
                        {busy === f.name ? t("backups.copying") : t("backups.copyToThisServer")}
                      </a>
                    </p>
                  </div>
                ))
              ) : (
                <p className="fc-muted">{t("backups.noBackupsThereYet")}</p>
              )
            ) : (
              <Actions>
                <Button variant="secondary" onClick={() => void list()} disabled={!!busy}>
                  {busy === "list" ? t("backups.looking") : t("backups.showTheBackupsThere")}
                </Button>
              </Actions>
            )}
            <Actions>
              <Button variant="secondary" onClick={() => void remove()} disabled={!!busy}>
                {t("backups.removeThisLocation")}
              </Button>
            </Actions>
            <p className="fc-muted">{t("backups.removingItHereLeavesTheFiles")}</p>
          </>
        ) : null}
        <Actions>
          <ButtonLink href="#backups">{t("backups.backToBackups")}</ButtonLink>
        </Actions>
      </Body>
    </>
  );
}
