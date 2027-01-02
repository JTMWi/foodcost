import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Arranged,
  Body,
  Button,
  ButtonLink,
  EmptyState,
  LinkLine,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  dateLocale,
  textsOf,
} from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/foodSafety.json";

const t = textsOf("admin", en);

type Kind = "fridge" | "freezer" | "hot" | "other";
const KINDS: Kind[] = ["fridge", "freezer", "hot", "other"];
/** What a new place of each kind starts with, as the server does (the person may change it). */
const STARTING: Record<Kind, { min: string; max: string }> = {
  fridge: { min: "", max: "7" },
  freezer: { min: "", max: "-18" },
  hot: { min: "60", max: "" },
  other: { min: "", max: "" },
};
interface Site {
  id: string;
  name: string;
}
interface Point {
  id: string;
  siteId: string;
  name: string;
  kind: Kind;
  minC: number | null;
  maxC: number | null;
  checksPerDay: number;
}
interface Reading {
  id: string;
  pointId: string;
  celsius: number;
  at: number;
  source: "typed" | "sensor";
  note: string | null;
  outOfRange: boolean;
  previousCelsius: number | null;
}
interface Settings {
  mode: "simple" | "full";
  keepMonths: number | null;
  keepMonthsNow: number;
}
interface Form {
  id: string | null;
  siteId: string;
  name: string;
  kind: Kind;
  min: string;
  max: string;
  checks: string;
}

const number = (v: string): number | null => {
  const n = Number(v.replace(",", ".").trim());
  return v.trim() && Number.isFinite(n) ? n : null;
};
const degrees = (n: number) => n.toLocaleString(dateLocale(), { maximumFractionDigits: 1 });
const whenText = (ms: number) =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(ms);
const kindWord = (k: Kind) =>
  ({
    fridge: t("foodSafety.kindFridge"),
    freezer: t("foodSafety.kindFreezer"),
    hot: t("foodSafety.kindHot"),
    other: t("foodSafety.kindOther"),
  })[k];
function limitText(p: { minC: number | null; maxC: number | null }): string {
  if (p.minC != null && p.maxC != null) return t("foodSafety.limitBoth", { min: degrees(p.minC), max: degrees(p.maxC) });
  if (p.maxC != null) return t("foodSafety.limitMax", { max: degrees(p.maxC) });
  if (p.minC != null) return t("foodSafety.limitMin", { min: degrees(p.minC) });
  return t("foodSafety.noLimit");
}
const csvHref = () => `/api/kitchen/food-safety/readings?format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`;

/**
 * Food safety, temperature checks (ADR 0051): the places that are checked and their limits, how records are kept, and the readings, which
 * a person may correct (the first figure stays beside the new one). It helps a business keep its records; the words claim nothing about
 * what the food safety authority asks.
 */
export function FoodSafetyScreen() {
  const [sites, setSites] = useState<Site[]>([]);
  const [points, setPoints] = useState<Point[] | null>(null);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saidText, setSaid] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [onlyOut, setOnlyOut] = useState(false);
  const [mode, setMode] = useState<"simple" | "full">("simple");
  const [keep, setKeep] = useState("");
  const [busy, setBusy] = useState(false);
  const [fixing, setFixing] = useState<{ id: string; celsius: string; note: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, p, r, cfg] = await Promise.all([
        api<Site[]>("/kitchen/sites"),
        api<Point[]>("/kitchen/food-safety/points"),
        api<Reading[]>(`/kitchen/food-safety/readings?limit=40${onlyOut ? "&out=1" : ""}`),
        api<Settings>("/kitchen/food-safety/settings"),
      ]);
      setSites(s);
      setPoints(p);
      setReadings(r);
      setSettings(cfg);
      setMode(cfg.mode);
      setKeep(cfg.keepMonths == null ? "" : String(cfg.keepMonths));
    } catch (e) {
      setPoints((p) => p ?? []);
      setError(errorText(e));
    }
  }, [onlyOut]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(work: () => Promise<void>, done: string) {
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      await work();
      setSaid(done);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function openNew() {
    const kind: Kind = "fridge";
    setForm({ id: null, siteId: sites[0]?.id ?? "", name: "", kind, ...STARTING[kind], checks: "1" });
  }
  function pickKind(kind: Kind) {
    if (!form) return;
    // A place that has not been saved yet takes the starting limits of its kind; one that exists keeps what was typed.
    setForm(form.id ? { ...form, kind } : { ...form, kind, ...STARTING[kind] });
  }
  async function savePoint(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    const minC = number(form.min);
    const maxC = number(form.max);
    const checks = number(form.checks);
    if (!form.name.trim()) return setError(t("foodSafety.needsName"));
    if (form.min.trim() && minC == null) return setError(t("foodSafety.needsLimit"));
    if (form.max.trim() && maxC == null) return setError(t("foodSafety.needsLimit"));
    if (checks == null || !Number.isInteger(checks) || checks < 0) return setError(t("foodSafety.needsChecks"));
    const body = { siteId: form.siteId, name: form.name, kind: form.kind, minC, maxC, checksPerDay: checks };
    await act(async () => {
      if (form.id) await api(`/kitchen/food-safety/points/${form.id}`, { method: "PUT", body });
      else await api("/kitchen/food-safety/points", { method: "POST", body });
      setForm(null);
    }, t("foodSafety.placeSaved"));
  }
  const saveSettings = () =>
    act(async () => {
      const months = keep.trim() ? number(keep) : null;
      if (keep.trim() && months == null) throw new Error(t("foodSafety.needsMonths"));
      await api("/kitchen/food-safety/settings", { method: "PUT", body: { mode, keepMonths: months } });
    }, t("foodSafety.settingsSaved"));
  const saveFix = () =>
    act(async () => {
      if (!fixing) return;
      const celsius = number(fixing.celsius);
      if (celsius == null) throw new Error(t("foodSafety.needsNumber"));
      await api(`/kitchen/food-safety/readings/${fixing.id}`, { method: "PUT", body: { celsius, note: fixing.note.trim() || null } });
      setFixing(null);
    }, t("foodSafety.readingCorrected"));

  const nameOf = (id: string) => points?.find((p) => p.id === id)?.name ?? "";
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? "";

  return (
    <>
      <ScreenHeader
        kicker={t("foodSafety.backOffice")}
        title={t("foodSafety.title")}
        actionMenu={form ? undefined : <Button onClick={openNew}>{t("foodSafety.addPlace")}</Button>}
      />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {saidText ? <Notice toast>{saidText}</Notice> : null}
        <Arranged
          kind="backOffice"
          page="list"
          parts={[{ block: "helpLine", node: <p className="fc-line__sub">{t("foodSafety.intro")}</p> }]}
        >
          {form ? (
            <form onSubmit={(e) => void savePoint(e)} noValidate>
              <TextField label={t("foodSafety.name")} value={form.name} onChange={(v) => setForm({ ...form, name: v })} required />
              {sites.length > 1 ? (
                <SelectField
                  label={t("foodSafety.site")}
                  value={form.siteId}
                  onChange={(v) => setForm({ ...form, siteId: v })}
                  options={sites.map((s) => ({ value: s.id, label: s.name }))}
                />
              ) : null}
              <SelectField
                label={t("foodSafety.kind")}
                value={form.kind}
                onChange={(v) => pickKind(v as Kind)}
                options={KINDS.map((k) => ({ value: k, label: kindWord(k) }))}
              />
              <TextField label={t("foodSafety.min")} value={form.min} onChange={(v) => setForm({ ...form, min: v })} inputMode="decimal" />
              <TextField label={t("foodSafety.max")} value={form.max} onChange={(v) => setForm({ ...form, max: v })} inputMode="decimal" />
              <TextField
                label={t("foodSafety.checksPerDay")}
                value={form.checks}
                onChange={(v) => setForm({ ...form, checks: v })}
                inputMode="numeric"
                hint={t("foodSafety.checksHint")}
              />
              <Actions>
                <Button type="submit" disabled={busy}>
                  {t("foodSafety.savePlace")}
                </Button>
                <Button variant="secondary" onClick={() => setForm(null)}>
                  {t("foodSafety.cancel")}
                </Button>
                {form.id ? (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void act(async () => {
                        await api(`/kitchen/food-safety/points/${form.id}/archive`, { method: "POST", body: { archived: true } });
                        setForm(null);
                      }, t("foodSafety.placeArchived"))
                    }
                  >
                    {t("foodSafety.archive")}
                  </Button>
                ) : null}
              </Actions>
            </form>
          ) : null}

          <h2 className="fc-h2">{t("foodSafety.places")}</h2>
          {points && points.length === 0 ? <EmptyState>{t("foodSafety.noPlaces")}</EmptyState> : null}
          {(points ?? []).map((p) => (
            <LinkLine
              key={p.id}
              href="#foodSafety"
              label={<strong>{p.name}</strong>}
              sub={[kindWord(p.kind), sites.length > 1 ? siteName(p.siteId) : null, limitText(p)].filter(Boolean).join(" · ")}
              value={t("foodSafety.perDay", { count: p.checksPerDay })}
              onOpen={() =>
                setForm({
                  id: p.id,
                  siteId: p.siteId,
                  name: p.name,
                  kind: p.kind,
                  min: p.minC == null ? "" : String(p.minC),
                  max: p.maxC == null ? "" : String(p.maxC),
                  checks: String(p.checksPerDay),
                })
              }
            />
          ))}

          <h2 className="fc-h2">{t("foodSafety.howRecordsAreKept")}</h2>
          {settings ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveSettings();
              }}
              noValidate
            >
              <SelectField
                label={t("foodSafety.mode")}
                value={mode}
                onChange={(v) => setMode(v as "simple" | "full")}
                options={[
                  { value: "simple", label: t("foodSafety.modeSimple") },
                  { value: "full", label: t("foodSafety.modeFull") },
                ]}
                hint={t("foodSafety.modeHint")}
              />
              <TextField
                label={t("foodSafety.keepMonths")}
                value={keep}
                onChange={setKeep}
                inputMode="numeric"
                hint={t("foodSafety.keepHint", { count: settings.keepMonthsNow })}
              />
              <Actions>
                <Button type="submit" variant="secondary" disabled={busy}>
                  {t("foodSafety.saveSettings")}
                </Button>
              </Actions>
            </form>
          ) : null}

          <h2 className="fc-h2">{t("foodSafety.readings")}</h2>
          <Actions>
            <Button variant="secondary" onClick={() => setOnlyOut(!onlyOut)}>
              {onlyOut ? t("foodSafety.showAll") : t("foodSafety.onlyOutOfLimit")}
            </Button>
            <ButtonLink href={csvHref()} variant="secondary">
              {t("foodSafety.download")}
            </ButtonLink>
          </Actions>
          {readings.length === 0 ? <EmptyState>{t("foodSafety.noReadings")}</EmptyState> : null}
          {readings.map((r) => (
            <div key={r.id}>
              <LinkLine
                href="#foodSafety"
                label={<strong>{nameOf(r.pointId)}</strong>}
                sub={[
                  whenText(r.at),
                  r.source === "sensor" ? t("foodSafety.bySensor") : null,
                  r.previousCelsius != null ? t("foodSafety.wasBefore", { value: degrees(r.previousCelsius) }) : null,
                  r.note,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value={
                  <span className={r.outOfRange ? "fc-delta--bad" : undefined}>
                    {r.outOfRange ? t("foodSafety.outOfLimit", { value: degrees(r.celsius) }) : `${degrees(r.celsius)} °C`}
                  </span>
                }
                onOpen={() => setFixing({ id: r.id, celsius: String(r.celsius), note: r.note ?? "" })}
              />
              {fixing?.id === r.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveFix();
                  }}
                  noValidate
                >
                  <TextField
                    label={t("foodSafety.correctedTemperature")}
                    value={fixing.celsius}
                    onChange={(v) => setFixing({ ...fixing, celsius: v })}
                    inputMode="decimal"
                  />
                  <TextField label={t("foodSafety.note")} value={fixing.note} onChange={(v) => setFixing({ ...fixing, note: v })} />
                  <Actions>
                    <Button type="submit" variant="secondary" disabled={busy}>
                      {t("foodSafety.saveCorrection")}
                    </Button>
                    <Button variant="secondary" onClick={() => setFixing(null)}>
                      {t("foodSafety.cancel")}
                    </Button>
                  </Actions>
                </form>
              ) : null}
            </div>
          ))}
        </Arranged>
      </Body>
    </>
  );
}
