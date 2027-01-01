import { useEffect, useState, type FormEvent } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  FilterChips,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  ToggleChips,
  textsOf,
  useRecord,
  dateLocale,
  availableLanguages,
  languageName,
} from "@foodcost/ui";
import { api, errorText, may, ApiError } from "../api.ts";
import { Slides } from "./Slides.tsx";
import en from "../locales/en/screens.json";

const t = textsOf("admin", en);

type Mode = "kitchen" | "prep" | "menu" | "display" | "clock" | "pictures" | "board" | "other";
interface Screen {
  id: string;
  name: string;
  siteId: string;
  mode: string | null;
  /** A clock kiosk's own report of punches it holds unsent. */
  unsent?: { count: number; oldest: number | null } | null;
  config: Record<string, unknown>;
  lastSeenAt: number | null;
  /** False for a screen a restored backup brought back: it is listed, and no screen shows it until one is paired onto it. */
  paired?: boolean;
}
interface Site {
  id: string;
  name: string;
}
/** A kitchen station (pasta, desserts) of one site; a business without food costing has none. */
interface Station {
  id: string;
  siteId: string;
  name: string;
}
interface Loaded {
  screens: Screen[];
  sites: Site[];
  stations: Station[];
}

const MODES = (): { value: Mode; label: string; hint: string }[] => [
  { value: "kitchen", label: t("screens.modeKitchen"), hint: t("screens.modeHintKitchen") },
  { value: "prep", label: t("screens.modePrep"), hint: t("screens.modeHintPrep") },
  { value: "menu", label: t("screens.modeMenu"), hint: t("screens.modeHintMenu") },
  { value: "display", label: t("screens.modeDisplay"), hint: t("screens.modeHintDisplay") },
  { value: "clock", label: t("screens.modeClock"), hint: t("screens.modeHintClock") },
  { value: "pictures", label: t("screens.modePictures"), hint: t("screens.modeHintPictures") },
  { value: "board", label: t("screens.modeBoard"), hint: t("screens.modeHintBoard") },
  { value: "other", label: t("screens.modeOther"), hint: t("screens.modeHintOther") },
];
/** What a clock kiosk said about the punches it holds unsent: how many, and how long the oldest has waited. */
const unsentText = (u: Screen["unsent"]) =>
  u && u.count > 0
    ? ` · ${u.oldest ? t("screens.unsentOldest", { count: u.count, hours: Math.max(1, Math.round((Date.now() - u.oldest) / 3_600_000)) }) : t("screens.unsent", { count: u.count })}`
    : "";
/** Until when a prep display is helping with orders; null when it is not. */
const helpingUntil = (s: Screen, now: number): number | null =>
  s.mode === "prep" && typeof s.config.ordersUntil === "number" && s.config.ordersUntil > now ? s.config.ordersUntil : null;
const clock = (at: number) => new Date(at).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
const modeName = (mode: string | null) => MODES().find((m) => m.value === mode)?.label ?? t("screens.modeUnknown");

function seen(at: number | null, now: number): string {
  if (at == null) return t("screens.neverSeen");
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 2) return t("screens.seenJustNow");
  if (min < 120) return t("screens.seenMinutes", { count: min });
  return t("screens.seenHours", { count: Math.round(min / 60) });
}

/** A screen that came back with a restored backup: the code of the screen in front of you pairs it, and it keeps its name, what it shows and its pictures. */
function PairAgain({ screen, onDone }: { screen: Screen; onDone: (text: string) => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function pair(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api(`/kitchen/screens/${screen.id}/pair`, { method: "POST", body: { code } });
      onDone(t("screens.paired", { name: screen.name }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={pair} noValidate>
      <p className="fc-line__sub">{t("screens.notPairedHint")}</p>
      <TextField
        label={t("screens.codeFor", { name: screen.name })}
        value={code}
        onChange={setCode}
        hint={t("screens.codeHint")}
        error={error}
      />
      <Actions>
        <Button type="submit" variant="secondary" disabled={busy || !code.trim()}>
          {t("screens.pairAgain")}
        </Button>
      </Actions>
    </form>
  );
}

/** Pair a screen with the code it shows, say what it shows, change that later, or remove it. Managers see the list; owners and admins change it. */
export function ScreensScreen({ role }: { role: string }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<Loaded>(
    () =>
      Promise.all([
        api<{ screens: Screen[] }>("/kitchen/screens"),
        api<Site[]>("/kitchen/sites"),
        // Stations belong to food costing: where that is off there are none, and the screens work without them.
        api<{ stations: Station[] }>("/kitchen/stations").catch(() => ({ stations: [] as Station[] })),
      ]).then(([a, sites, b]) => ({ screens: a.screens, sites, stations: b.stations })),
    `screens-${reload}`,
  );
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const canWrite = may(role, "device", "write");
  const [message, setMessage] = useState<string | null>(null);
  const done = (text: string) => {
    setEditing(null);
    setMessage(text);
    setReload((n) => n + 1);
  };
  const [failed, setFailed] = useState<string | null>(null);
  /** The prep display that was asked to start, while the question "which station?" is open. */
  const [asking, setAsking] = useState<string | null>(null);
  /** A prep display starts or stops helping with orders: the same switch as the button on the screen itself. */
  async function orders(s: Screen, on: boolean, stationId: string | null = null) {
    setFailed(null);
    setAsking(null);
    try {
      await api(`/kitchen/screens/${s.id}/orders`, { method: "POST", body: { on, stationId } });
      done(on ? t("screens.prepStarted", { name: s.name }) : t("screens.prepStopped", { name: s.name }));
    } catch (e) {
      setFailed(e instanceof Error && e.message ? e.message : t("screens.prepFailed"));
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("screens.backOffice")} title={t("screens.screens")} />
      <Body>
        {message ? <Notice tone="info">{message}</Notice> : null}
        {failed ? (
          <Notice tone="error" toast>
            {failed}
          </Notice>
        ) : null}
        <RecordGate record={record}>
          {(loaded) => {
            const data = loaded!;
            const edited = editing && editing !== "new" ? data.screens.find((s) => s.id === editing) : undefined;
            return (
              <>
                <p className="fc-line__sub">{t("screens.intro")}</p>
                {editing && canWrite ? (
                  <ScreenForm
                    key={editing}
                    sites={data.sites}
                    stations={data.stations}
                    screen={edited ?? null}
                    onDone={done}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <>
                    {data.screens.length === 0 ? <EmptyState>{t("screens.none")}</EmptyState> : null}
                    {data.screens.map((s) => {
                      const helping = helpingUntil(s, Date.now());
                      const here = data.stations.filter((x) => x.siteId === s.siteId);
                      const helped = here.find((x) => x.id === s.config.ordersStation)?.name;
                      return (
                        <div key={s.id} className="bo-screen">
                          <Line
                            label={s.name}
                            sub={`${data.sites.find((x) => x.id === s.siteId)?.name ?? ""} · ${s.paired === false ? t("screens.notPaired") : seen(s.lastSeenAt, Date.now())}${unsentText(s.unsent)}`}
                            value={modeName(s.mode)}
                          />
                          {s.paired === false && canWrite ? <PairAgain screen={s} onDone={done} /> : null}
                          {helping ? (
                            <p className="fc-line__sub">
                              {helped
                                ? t("screens.prepHelpingStation", { time: clock(helping), station: helped })
                                : t("screens.prepHelping", { time: clock(helping) })}
                            </p>
                          ) : null}
                          {canWrite && asking === s.id ? (
                            <>
                              <p className="fc-line__label">{t("screens.prepWhich")}</p>
                              <Actions>
                                <Button variant="secondary" onClick={() => void orders(s, true)}>
                                  {t("screens.prepAll")}
                                </Button>
                                {here.map((x) => (
                                  <Button key={x.id} variant="secondary" onClick={() => void orders(s, true, x.id)}>
                                    {x.name}
                                  </Button>
                                ))}
                              </Actions>
                            </>
                          ) : null}
                          {canWrite ? (
                            <Actions>
                              {s.mode === "prep" ? (
                                <Button
                                  variant="secondary"
                                  onClick={() => (!helping && here.length > 0 ? setAsking(s.id) : void orders(s, !helping))}
                                  label={
                                    helping ? t("screens.prepStopNamed", { name: s.name }) : t("screens.prepStartNamed", { name: s.name })
                                  }
                                >
                                  {helping ? t("screens.prepStop") : t("screens.prepStart")}
                                </Button>
                              ) : null}
                              <Button
                                variant="secondary"
                                onClick={() => setEditing(s.id)}
                                label={t("screens.changeNamed", { name: s.name })}
                              >
                                {t("screens.change")}
                              </Button>
                            </Actions>
                          ) : null}
                        </div>
                      );
                    })}
                    {canWrite ? (
                      <Actions>
                        <Button onClick={() => setEditing("new")}>{t("screens.add")}</Button>
                      </Actions>
                    ) : null}
                  </>
                )}
              </>
            );
          }}
        </RecordGate>
      </Body>
    </>
  );
}

function ScreenForm({
  sites,
  stations,
  screen,
  onDone,
  onCancel,
}: {
  sites: Site[];
  stations: Station[];
  screen: Screen | null;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(screen?.name ?? "");
  const [siteId, setSiteId] = useState(screen?.siteId ?? sites[0]?.id ?? "");
  const [language, setLanguage] = useState(typeof screen?.config?.language === "string" ? screen.config.language : "");
  const [mode, setMode] = useState<Mode>((screen?.mode as Mode | null) ?? "display");
  const cfg = screen?.config ?? {};
  const [notice, setNotice] = useState(String(cfg.notice ?? ""));
  const [special, setSpecial] = useState(String(cfg.special ?? ""));
  const [showHours, setShowHours] = useState(cfg.showHours !== false);
  const [reminder, setReminder] = useState(cfg.showAllergenReminder === true);
  const [channel, setChannel] = useState(String(cfg.channel ?? "dine_in"));
  const [categories, setCategories] = useState(Array.isArray(cfg.categories) ? (cfg.categories as string[]).join(", ") : "");
  const [textSize, setTextSize] = useState(String(cfg.textSize ?? 2));
  const [showPrices, setShowPrices] = useState(cfg.showPrices !== false);
  const [showAllergens, setShowAllergens] = useState(cfg.showAllergens !== false);
  // What a menu screen shows: the plain list set here, a built menu, or a schedule that picks one (phase 6).
  const [source, setSource] = useState<"plain" | "menu" | "turn" | "schedule">(
    cfg.scheduleId ? "schedule" : Array.isArray(cfg.menuIds) && cfg.menuIds.length >= 2 ? "turn" : cfg.menuId ? "menu" : "plain",
  );
  // Several menus in turn: in the order they were tapped.
  const [menuIds, setMenuIds] = useState<string[]>(Array.isArray(cfg.menuIds) ? (cfg.menuIds as string[]) : []);
  const [turnSeconds, setTurnSeconds] = useState(String(cfg.turnSeconds ?? 20));
  const [quarterTurn, setQuarterTurn] = useState<"none" | "right" | "left">(
    cfg.quarterTurn === "right" || cfg.quarterTurn === "left" ? cfg.quarterTurn : "none",
  );
  const [menuId, setMenuId] = useState(String(cfg.menuId ?? ""));
  const [scheduleId, setScheduleId] = useState(String(cfg.scheduleId ?? ""));
  const [built, setBuilt] = useState<{ menus: { id: string; name: string }[]; schedules: { id: string; name: string }[] }>({
    menus: [],
    schedules: [],
  });
  useEffect(() => {
    if (mode !== "menu") return;
    api<typeof built>("/kitchen/menus").then(
      (r) => {
        setBuilt({ menus: r.menus, schedules: r.schedules });
        setMenuId((id) => id || r.menus[0]?.id || "");
        setScheduleId((id) => id || r.schedules[0]?.id || "");
      },
      () => {},
    );
  }, [mode]);
  const [offline, setOffline] = useState(cfg.offline === true);
  // What a clock kiosk clocks in with: a QR code for a phone (the default; the PIN pad shows while there is no connection), the PIN pad, or both.
  const [clockEntry, setClockEntry] = useState<"pin" | "qr" | "both">(
    cfg.clockEntry === "pin" || cfg.clockEntry === "both" ? cfg.clockEntry : "qr",
  );
  // A kitchen display: orders, tasks, or both with a switch; with both, what a new order does while the tasks are open.
  const [shown, setShown] = useState<string[]>(
    Array.isArray(cfg.stations) ? cfg.stations.filter((x): x is string => typeof x === "string") : [],
  );
  const [shows, setShows] = useState<"orders" | "tasks" | "both">(cfg.shows === "orders" || cfg.shows === "tasks" ? cfg.shows : "both");
  const [flash, setFlash] = useState(cfg.flash !== false);
  // The wait time screen: how long a finished order stays, and what shows.
  const [readyMinutes, setReadyMinutes] = useState(String(typeof cfg.readyMinutes === "number" ? cfg.readyMinutes : 10));
  const [showReceived, setShowReceived] = useState(cfg.showReceived !== false);
  const [showNames, setShowNames] = useState(cfg.showNames !== false);
  const [sound, setSound] = useState(cfg.sound !== false);
  const [othersLine, setOthersLine] = useState(cfg.othersLine !== false);
  const [taskLevel, setTaskLevel] = useState<"staff" | "cook" | "chef" | "manager">(
    cfg.taskLevel === "staff" || cfg.taskLevel === "chef" || cfg.taskLevel === "manager" ? cfg.taskLevel : "cook",
  );
  const [timerNumbers, setTimerNumbers] = useState(cfg.timerNumbers !== false);
  const [volume, setVolume] = useState(typeof cfg.volume === "number" ? (cfg.volume <= 35 ? "30" : cfg.volume >= 85 ? "100" : "60") : "60");
  const [page, setPage] = useState<"whoWorks" | "notice">(cfg.page === "notice" ? "notice" : "whoWorks");
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);

  // The stations of the site the screen is at; a kitchen display that shows orders may be given some of them.
  const atSite = stations.filter((x) => x.siteId === (screen?.siteId ?? siteId));
  const config = () => ({ ...modeConfig(), language: language || null });
  const modeConfig = () =>
    mode === "menu"
      ? {
          channel,
          categories: categories
            .split(",")
            .map((c) => c.trim())
            .filter(Boolean),
          textSize: Number(textSize),
          showPrices,
          showAllergens,
          menuId: source === "menu" ? menuId : null,
          scheduleId: source === "schedule" ? scheduleId : null,
          menuIds: source === "turn" ? menuIds : [],
          turnSeconds: Number(turnSeconds) || 20,
          quarterTurn,
        }
      : mode === "display"
        ? { notice, special, showHours, showAllergenReminder: reminder }
        : mode === "clock"
          ? { offline, clockEntry }
          : mode === "board"
            ? {
                readyMinutes: Number(readyMinutes) || 10,
                showReceived,
                showNames,
                sound,
                volume: Number(volume),
                textSize: Number(textSize),
              }
            : mode === "other"
              ? { page, notice }
              : mode === "kitchen"
                ? {
                    shows,
                    flash,
                    sound,
                    volume: Number(volume),
                    stations: shown.filter((id) => atSite.some((x) => x.id === id)),
                    othersLine,
                    timerNumbers,
                    taskLevel,
                  }
                : mode === "prep"
                  ? { taskLevel }
                  : {};
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      if (screen) {
        await api(`/kitchen/screens/${screen.id}`, { method: "PATCH", body: { name, mode, config: config() } });
        onDone(t("screens.saved", { name }));
      } else {
        await api("/kitchen/screens", { method: "POST", body: { code, siteId, name, mode, config: config() } });
        onDone(t("screens.paired", { name }));
      }
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : null, message: errorText(err) });
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (!screen) return;
    try {
      await api(`/kitchen/screens/${screen.id}`, { method: "DELETE" });
      onDone(t("screens.removed", { name: screen.name }));
    } catch (err) {
      setError({ field: null, message: errorText(err) });
    }
  }
  const bad = (field: string) => (error?.field === field ? error.message : null);
  return (
    <form onSubmit={save} noValidate>
      {error && !error.field ? (
        <Notice tone="error" toast>
          {error.message}
        </Notice>
      ) : null}
      {screen ? null : (
        <TextField
          label={t("screens.code")}
          value={code}
          onChange={setCode}
          hint={t("screens.codeHint")}
          error={bad("code")}
          autoComplete="off"
        />
      )}
      <TextField label={t("screens.name")} value={name} onChange={setName} hint={t("screens.nameHint")} error={bad("name")} required />
      {availableLanguages().length > 1 ? (
        <SelectField
          label={t("screens.language")}
          hint={t("screens.languageHint")}
          value={language}
          onChange={setLanguage}
          options={[
            { value: "", label: t("screens.languageOwn") },
            ...availableLanguages().map((code) => ({ value: code, label: languageName(code) })),
          ]}
        />
      ) : null}
      {screen ? null : (
        <SelectField
          label={t("screens.site")}
          value={siteId}
          onChange={setSiteId}
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
        />
      )}
      <FilterChips
        label={t("screens.shows")}
        value={mode}
        onChange={setMode}
        options={MODES().map((m) => ({ value: m.value, label: m.label }))}
      />
      <p className="fc-line__sub">{MODES().find((m) => m.value === mode)?.hint}</p>
      {mode === "menu" ? (
        <>
          <FilterChips
            label={t("screens.menuSource")}
            value={source}
            onChange={setSource}
            options={[
              { value: "plain", label: t("screens.sourcePlain") },
              { value: "menu", label: t("screens.sourceMenu"), disabled: built.menus.length === 0 },
              { value: "turn", label: t("screens.sourceTurn"), disabled: built.menus.length < 2 },
              { value: "schedule", label: t("screens.sourceSchedule"), disabled: built.schedules.length === 0 },
            ]}
          />
          {source === "menu" ? (
            <SelectField
              label={t("screens.builtMenu")}
              value={menuId}
              onChange={setMenuId}
              options={built.menus.map((m) => ({ value: m.id, label: m.name }))}
            />
          ) : null}
          {source === "turn" ? (
            <>
              <ToggleChips
                label={t("screens.turnMenus")}
                value={menuIds.filter((id) => built.menus.some((m) => m.id === id))}
                onChange={setMenuIds}
                options={built.menus.map((m) => ({ value: m.id, label: m.name }))}
              />
              <p className="fc-line__sub">
                {menuIds.length < 2
                  ? t("screens.turnChooseTwo")
                  : t("screens.turnOrder", {
                      names: menuIds
                        .map((id) => built.menus.find((m) => m.id === id)?.name ?? "")
                        .filter(Boolean)
                        .join(", "),
                    })}
              </p>
              <TextField
                label={t("screens.turnSeconds")}
                value={turnSeconds}
                onChange={setTurnSeconds}
                inputMode="numeric"
                hint={t("screens.turnSecondsHint")}
              />
            </>
          ) : null}
          {source === "schedule" ? (
            <SelectField
              label={t("screens.builtSchedule")}
              value={scheduleId}
              onChange={setScheduleId}
              options={built.schedules.map((m) => ({ value: m.id, label: m.name }))}
            />
          ) : null}
          <div className="bo-choice">
            <span className="bo-choice__name" aria-hidden="true">
              {t("screens.quarterTurn")}
            </span>
            <FilterChips
              label={t("screens.quarterTurn")}
              value={quarterTurn}
              onChange={setQuarterTurn}
              options={[
                { value: "none", label: t("screens.quarterTurnNone") },
                { value: "right", label: t("screens.quarterTurnRight") },
                { value: "left", label: t("screens.quarterTurnLeft") },
              ]}
            />
          </div>
          <p className="fc-line__sub">{t("screens.quarterTurnHint")}</p>
          {source === "plain" ? (
            <>
              <FilterChips
                label={t("screens.channel")}
                value={channel}
                onChange={setChannel}
                options={[
                  { value: "dine_in", label: t("screens.channelDineIn") },
                  { value: "takeaway", label: t("screens.channelTakeaway") },
                  { value: "delivery", label: t("screens.channelDelivery") },
                ]}
              />
              <TextField label={t("screens.categories")} value={categories} onChange={setCategories} hint={t("screens.categoriesHint")} />
              <FilterChips
                label={t("screens.textSize")}
                value={textSize}
                onChange={setTextSize}
                options={[
                  { value: "1", label: t("screens.small") },
                  { value: "2", label: t("screens.medium") },
                  { value: "3", label: t("screens.large") },
                ]}
              />
              <FilterChips
                label={t("screens.showPrices")}
                value={showPrices ? "on" : "off"}
                onChange={(v) => setShowPrices(v === "on")}
                options={[
                  { value: "on", label: t("screens.on") },
                  { value: "off", label: t("screens.off") },
                ]}
              />
              <FilterChips
                label={t("screens.showAllergens")}
                value={showAllergens ? "on" : "off"}
                onChange={(v) => setShowAllergens(v === "on")}
                options={[
                  { value: "on", label: t("screens.on") },
                  { value: "off", label: t("screens.off") },
                ]}
              />
              <p className="fc-line__sub">{t("screens.menuAwake")}</p>
            </>
          ) : (
            <p className="fc-line__sub">{t("screens.builtHint")}</p>
          )}
          <p className="fc-line__sub">{t("screens.menuAwake")}</p>
        </>
      ) : null}
      {mode === "display" ? (
        <>
          <TextField label={t("screens.notice")} value={notice} onChange={setNotice} hint={t("screens.noticeHint")} />
          <TextField label={t("screens.special")} value={special} onChange={setSpecial} />
          <FilterChips
            label={t("screens.showHours")}
            value={showHours ? "on" : "off"}
            onChange={(v) => setShowHours(v === "on")}
            options={[
              { value: "on", label: t("screens.on") },
              { value: "off", label: t("screens.off") },
            ]}
          />
          <FilterChips
            label={t("screens.allergenReminder")}
            value={reminder ? "on" : "off"}
            onChange={(v) => setReminder(v === "on")}
            options={[
              { value: "on", label: t("screens.on") },
              { value: "off", label: t("screens.off") },
            ]}
          />
        </>
      ) : null}
      {mode === "kitchen" || mode === "prep" ? (
        <>
          {mode === "prep" || shows !== "orders" ? (
            <>
              <FilterChips
                label={t("screens.taskLevel")}
                value={taskLevel}
                onChange={setTaskLevel}
                options={[
                  { value: "staff", label: t("screens.taskLevelStaff") },
                  { value: "cook", label: t("screens.taskLevelCook") },
                  { value: "chef", label: t("screens.taskLevelChef") },
                  { value: "manager", label: t("screens.taskLevelManager") },
                ]}
              />
              <p className="fc-line__sub">{t("screens.taskLevelHint")}</p>
            </>
          ) : null}
        </>
      ) : null}
      {mode === "kitchen" ? (
        <>
          <FilterChips
            label={t("screens.kitchenShows")}
            value={shows}
            onChange={setShows}
            options={[
              { value: "orders", label: t("screens.kitchenOrders") },
              { value: "tasks", label: t("screens.kitchenTasks") },
              { value: "both", label: t("screens.kitchenBoth") },
            ]}
          />
          <p className="fc-line__sub">
            {shows === "orders"
              ? t("screens.kitchenOrdersHint")
              : shows === "tasks"
                ? t("screens.kitchenTasksHint")
                : t("screens.kitchenBothHint")}
          </p>
          {shows === "both" ? (
            <>
              <p className="fc-line__label">{t("screens.kitchenFlash")}</p>
              <FilterChips
                label={t("screens.kitchenFlash")}
                value={flash ? "on" : "off"}
                onChange={(v) => setFlash(v === "on")}
                options={[
                  { value: "on", label: t("screens.on") },
                  { value: "off", label: t("screens.off") },
                ]}
              />
              <p className="fc-line__sub">{t("screens.kitchenFlashHint")}</p>
              <p className="fc-line__label">{t("screens.kitchenSound")}</p>
              <FilterChips
                label={t("screens.kitchenSound")}
                value={sound ? "on" : "off"}
                onChange={(v) => setSound(v === "on")}
                options={[
                  { value: "on", label: t("screens.on") },
                  { value: "off", label: t("screens.off") },
                ]}
              />
              <p className="fc-line__sub">{t("screens.kitchenSoundHint")}</p>
              {sound ? (
                <>
                  <p className="fc-line__label">{t("screens.kitchenVolume")}</p>
                  <FilterChips
                    label={t("screens.kitchenVolume")}
                    value={volume}
                    onChange={setVolume}
                    options={[
                      { value: "30", label: t("screens.kitchenQuiet") },
                      { value: "60", label: t("screens.kitchenNormal") },
                      { value: "100", label: t("screens.kitchenLoud") },
                    ]}
                  />
                </>
              ) : null}
            </>
          ) : null}
          {shows !== "tasks" ? (
            <>
              <p className="fc-line__label">{t("screens.kitchenOthers")}</p>
              <FilterChips
                label={t("screens.kitchenOthers")}
                value={othersLine ? "on" : "off"}
                onChange={(v) => setOthersLine(v === "on")}
                options={[
                  { value: "on", label: t("screens.on") },
                  { value: "off", label: t("screens.off") },
                ]}
              />
              <p className="fc-line__sub">{t("screens.kitchenOthersHint")}</p>
              <p className="fc-line__label">{t("screens.kitchenMinutes")}</p>
              <FilterChips
                label={t("screens.kitchenMinutes")}
                value={timerNumbers ? "on" : "off"}
                onChange={(v) => setTimerNumbers(v === "on")}
                options={[
                  { value: "on", label: t("screens.on") },
                  { value: "off", label: t("screens.off") },
                ]}
              />
              <p className="fc-line__sub">{t("screens.kitchenMinutesHint")}</p>
            </>
          ) : null}
          {shows !== "tasks" && atSite.length > 0 ? (
            <>
              <ToggleChips
                label={t("screens.kitchenStations")}
                value={shown.filter((id) => atSite.some((x) => x.id === id))}
                onChange={setShown}
                options={atSite.map((x) => ({ value: x.id, label: x.name }))}
              />
              <p className="fc-line__sub">{t("screens.kitchenStationsHint")}</p>
            </>
          ) : null}
        </>
      ) : null}
      {mode === "clock" ? (
        <>
          <FilterChips
            label={t("screens.clockEntry")}
            value={clockEntry}
            onChange={(v) => setClockEntry(v === "pin" || v === "both" ? v : "qr")}
            options={[
              { value: "qr", label: t("screens.clockEntryQr") },
              { value: "both", label: t("screens.clockEntryBoth") },
              { value: "pin", label: t("screens.clockEntryPin") },
            ]}
          />
          <p className="fc-line__sub">{clockEntry === "pin" ? t("screens.clockEntryHintPin") : t("screens.clockEntryHintQr")}</p>
          <FilterChips
            label={t("screens.offlineUse")}
            value={offline ? "on" : "off"}
            onChange={(v) => setOffline(v === "on")}
            options={[
              { value: "on", label: t("screens.on") },
              { value: "off", label: t("screens.off") },
            ]}
          />
          <p className="fc-line__sub">{t("screens.offlineHint")}</p>
          <h3>{t("screens.lockTitle")}</h3>
          <ul>
            <li>{t("screens.lockAndroid")}</li>
            <li>{t("screens.lockIpad")}</li>
            <li>{t("screens.lockWindows")}</li>
            <li>{t("screens.lockChrome")}</li>
          </ul>
        </>
      ) : null}
      {mode === "pictures" ? (
        screen && screen.mode === "pictures" ? (
          <Slides screenId={screen.id} />
        ) : (
          <p className="fc-line__sub">{t("screens.savePicturesFirst")}</p>
        )
      ) : null}
      {mode === "board" ? (
        <>
          <p className="fc-line__sub">{t("screens.boardHow")}</p>
          <FilterChips
            label={t("screens.boardColumns")}
            value={showReceived ? "three" : "two"}
            onChange={(v) => setShowReceived(v === "three")}
            options={[
              { value: "three", label: t("screens.boardThree") },
              { value: "two", label: t("screens.boardTwo") },
            ]}
          />
          <FilterChips
            label={t("screens.boardWho")}
            value={showNames ? "names" : "numbers"}
            onChange={(v) => setShowNames(v === "names")}
            options={[
              { value: "names", label: t("screens.boardNames") },
              { value: "numbers", label: t("screens.boardNumbers") },
            ]}
          />
          <FilterChips
            label={t("screens.boardStays")}
            value={readyMinutes}
            onChange={setReadyMinutes}
            options={[
              { value: "5", label: t("screens.boardMinutes", { count: 5 }) },
              { value: "10", label: t("screens.boardMinutes", { count: 10 }) },
              { value: "20", label: t("screens.boardMinutes", { count: 20 }) },
              { value: "30", label: t("screens.boardMinutes", { count: 30 }) },
            ]}
          />
          <p className="fc-line__sub">{t("screens.boardStaysHint")}</p>
          <FilterChips
            label={t("screens.textSize")}
            value={textSize}
            onChange={setTextSize}
            options={[
              { value: "1", label: t("screens.small") },
              { value: "2", label: t("screens.medium") },
              { value: "3", label: t("screens.large") },
            ]}
          />
          <FilterChips
            label={t("screens.boardSound")}
            value={sound ? "on" : "off"}
            onChange={(v) => setSound(v === "on")}
            options={[
              { value: "on", label: t("screens.on") },
              { value: "off", label: t("screens.off") },
            ]}
          />
          <p className="fc-line__sub">{t("screens.kitchenSoundHint")}</p>
        </>
      ) : null}
      {mode === "other" ? (
        <>
          <FilterChips
            label={t("screens.page")}
            value={page}
            onChange={setPage}
            options={[
              { value: "whoWorks", label: t("screens.pageWhoWorks") },
              { value: "notice", label: t("screens.pageNotice") },
            ]}
          />
          {page === "notice" ? <TextField label={t("screens.notice")} value={notice} onChange={setNotice} /> : null}
        </>
      ) : null}
      <Actions>
        <Button type="submit" disabled={saving}>
          {screen ? t("screens.save") : t("screens.pair")}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t("screens.cancel")}
        </Button>
        {screen ? (
          removing ? (
            <Button variant="secondary" onClick={() => void remove()}>
              {t("screens.reallyRemove")}
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setRemoving(true)}>
              {t("screens.remove")}
            </Button>
          )
        ) : null}
      </Actions>
    </form>
  );
}
