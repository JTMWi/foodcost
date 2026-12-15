import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, copyText, FilterChips, Notice, ScreenHeader, TextField, textsOf, ToggleChips } from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import en from "../locales/en/clockRules.json";

const t = textsOf("admin", en);

type Method = "ip" | "code" | "tag" | "circle";
interface Rules {
  own: "anywhere" | "place" | "off";
  methods: Method[];
  outside: "block" | "flag";
  ips: string[];
  circle: { lat: number; lng: number; radius: number } | null;
}
interface SiteRules {
  id: string;
  name: string;
  rules: Rules;
  tagUrl: string | null;
}

const methodOptions = (): { value: Method; label: string }[] => [
  { value: "ip", label: t("clockRules.methodIp") },
  { value: "code", label: t("clockRules.methodCode") },
  { value: "tag", label: t("clockRules.methodTag") },
  { value: "circle", label: t("clockRules.methodCircle") },
];

/** Where people may clock in from their own phone, site by site (ADR 0029, phase 4). Managers may set it; the server checks again. */
export function ClockRulesScreen() {
  const [sites, setSites] = useState<SiteRules[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ sites: SiteRules[] }>("/kitchen/clock/rules").then(
      (r) => setSites(r.sites),
      (e) => setError(errorText(e)),
    );
  }, []);
  return (
    <>
      <ScreenHeader kicker={t("clockRules.backOffice")} title={t("clockRules.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <p className="fc-line__sub">{t("clockRules.intro")}</p>
        {!sites ? (
          error ? null : (
            <p>{t("clockRules.loading")}</p>
          )
        ) : sites.length === 0 ? (
          <p>{t("clockRules.none")}</p>
        ) : (
          sites.map((s) => <SiteForm key={s.id} site={s} only={sites.length === 1} />)
        )}
      </Body>
    </>
  );
}

/** `only`: the business has one site, so the heading need not name it. */
function SiteForm({ site, only }: { site: SiteRules; only: boolean }) {
  const r = site.rules;
  const [own, setOwn] = useState(r.own);
  const [methods, setMethods] = useState<Method[]>(r.methods);
  const [outside, setOutside] = useState(r.outside);
  const [ips, setIps] = useState(r.ips.join(", "));
  const [lat, setLat] = useState(r.circle ? String(r.circle.lat) : "");
  const [lng, setLng] = useState(r.circle ? String(r.circle.lng) : "");
  const [radius, setRadius] = useState(r.circle ? String(r.circle.radius) : "150");
  const [tagUrl, setTagUrl] = useState(site.tagUrl);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const bad = (field: string) => (error?.field === field ? error.message : null);
  const fail = (e: unknown) => setError({ field: e instanceof ApiError ? e.field : null, message: errorText(e) });

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNote(null);
    setBusy(true);
    try {
      const circle = methods.includes("circle") ? { lat: Number(lat), lng: Number(lng), radius: Number(radius) } : null;
      const saved = await api<{ tagUrl: string | null }>(`/kitchen/clock/rules/${site.id}`, {
        method: "PUT",
        body: {
          own,
          methods,
          outside,
          ips: ips
            .split(/[,\n]/)
            .map((x) => x.trim())
            .filter(Boolean),
          circle,
        },
      });
      setTagUrl(saved.tagUrl);
      setNote(t("clockRules.saved"));
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }
  async function addMine() {
    setError(null);
    setNote(null);
    try {
      const mine = await api<{ ip: string | null; behindProxy: boolean }>("/kitchen/clock/my-address");
      if (mine.behindProxy) return setError({ field: "ips", message: t("clockRules.mineProxy") });
      if (!mine.ip) return setError({ field: "ips", message: t("clockRules.mineNone") });
      const have = ips
        .split(/[,\n]/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (!have.includes(mine.ip)) setIps([...have, mine.ip].join(", "));
      setNote(t("clockRules.mineAdded", { ip: mine.ip }));
    } catch (err) {
      fail(err);
    }
  }
  function useMyPosition() {
    setError(null);
    setNote(t("clockRules.locating"));
    if (!navigator.geolocation || window.isSecureContext === false) {
      setNote(null);
      return setError({ field: "circle", message: t("clockRules.noLocation") });
    }
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setLat(p.coords.latitude.toFixed(5));
        setLng(p.coords.longitude.toFixed(5));
        setNote(null);
      },
      () => {
        setNote(null);
        setError({ field: "circle", message: t("clockRules.noLocation") });
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }
  async function newTag() {
    setError(null);
    try {
      const made = await api<{ tagUrl: string }>(`/kitchen/clock/rules/${site.id}/new-tag`, { method: "POST", body: {} });
      setTagUrl(made.tagUrl);
      setNote(t("clockRules.newTagDone"));
    } catch (err) {
      fail(err);
    }
  }
  async function copy() {
    if (!tagUrl) return;
    setNote((await copyText(tagUrl)) ? t("clockRules.copied") : t("clockRules.copyFailed"));
  }

  const heading = only ? t("clockRules.own") : t("clockRules.ownAt", { site: site.name });
  return (
    <form onSubmit={save} noValidate aria-label={site.name}>
      <h2 className="fc-h2">{heading}</h2>
      {error && error.field !== "ips" && error.field !== "circle" ? (
        <Notice tone="error" toast>
          {error.message}
        </Notice>
      ) : null}
      {note ? <Notice toast>{note}</Notice> : null}
      <FilterChips
        label={t("clockRules.own")}
        value={own}
        onChange={setOwn}
        options={[
          { value: "anywhere", label: t("clockRules.ownAnywhere") },
          { value: "place", label: t("clockRules.ownPlace") },
          { value: "off", label: t("clockRules.ownOff") },
        ]}
      />
      {own === "off" ? <p className="fc-line__sub">{t("clockRules.ownOffHint")}</p> : null}
      {own === "place" ? (
        <>
          <div className="ad-quiet-legend">
            <ToggleChips label={t("clockRules.methods")} options={methodOptions()} value={methods} onChange={setMethods} />
          </div>
          <p className="fc-line__sub">{t("clockRules.methodHint")}</p>
          {methods.includes("ip") ? (
            <>
              <TextField label={t("clockRules.ips")} hint={t("clockRules.ipsHint")} value={ips} onChange={setIps} error={bad("ips")} />
              <Actions>
                <Button variant="secondary" onClick={() => void addMine()}>
                  {t("clockRules.addMine")}
                </Button>
              </Actions>
            </>
          ) : null}
          {methods.includes("circle") ? (
            <>
              <h3>{t("clockRules.circle")}</h3>
              <p className="fc-line__sub">{t("clockRules.circleHint")}</p>
              <TextField label={t("clockRules.lat")} value={lat} onChange={setLat} inputMode="decimal" error={bad("circle")} />
              <TextField label={t("clockRules.lng")} value={lng} onChange={setLng} inputMode="decimal" />
              <TextField label={t("clockRules.radius")} value={radius} onChange={setRadius} inputMode="numeric" />
              <Actions>
                <Button variant="secondary" onClick={useMyPosition}>
                  {t("clockRules.useMine")}
                </Button>
              </Actions>
            </>
          ) : null}
          {methods.includes("code") ? <p className="fc-line__sub">{t("clockRules.codeHint")}</p> : null}
          {methods.includes("tag") ? (
            <>
              <h3>{t("clockRules.tag")}</h3>
              <p className="fc-line__sub">{t("clockRules.tagHint")}</p>
              {tagUrl ? (
                <p>
                  <code>{tagUrl}</code>
                </p>
              ) : (
                <p className="fc-line__sub">{t("clockRules.tagNone")}</p>
              )}
              <Actions>
                {tagUrl ? (
                  <Button variant="secondary" onClick={() => void copy()}>
                    {t("clockRules.copy")}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => void newTag()}>
                  {t("clockRules.newTag")}
                </Button>
              </Actions>
            </>
          ) : null}
          <p className="fc-line__sub">{t("clockRules.outside")}</p>
          <FilterChips
            label={t("clockRules.outside")}
            value={outside}
            onChange={setOutside}
            options={[
              { value: "block", label: t("clockRules.outsideBlock") },
              { value: "flag", label: t("clockRules.outsideFlag") },
            ]}
          />
        </>
      ) : null}
      <Actions>
        <Button type="submit" disabled={busy}>
          {t("clockRules.save")}
        </Button>
      </Actions>
    </form>
  );
}
