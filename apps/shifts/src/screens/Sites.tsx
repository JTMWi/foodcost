import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, Line, LinkLine, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, changesPeople, DAYS, problemOf, type Day, type Site } from "../api.ts";
import type { Company } from "../App.tsx";
import { Check } from "../form.tsx";
import en from "../locales/en/sites.json";

const t = textsOf("shifts", en);

const dayNames = (): Record<Day, string> => ({
  mon: t("sites.monday"),
  tue: t("sites.tuesday"),
  wed: t("sites.wednesday"),
  thu: t("sites.thursday"),
  fri: t("sites.friday"),
  sat: t("sites.saturday"),
  sun: t("sites.sunday"),
});
const NO_HOURS: Record<Day, string> = { mon: "", tue: "", wed: "", thu: "", fri: "", sat: "", sun: "" };

/** Every time zone the browser knows, with the current one first in line even when the browser doesn't list it. */
function timeZones(current: string): string[] {
  let all: string[] = [];
  try {
    all = Intl.supportedValuesOf("timeZone");
  } catch {
    // An older browser: the current one is the only choice.
  }
  return all.includes(current) ? all : [current, ...all];
}
const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Brussels";

/** How many days a week a site is open, for the list. */
const openDays = (site: Site) => DAYS.filter((d) => site.hours[d] !== "").length;

export function SiteList({ company, go }: { company: Company; go: (path: string) => void }) {
  const [sites, setSites] = useState<Site[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edits = changesPeople(company.role);

  const load = useCallback(
    () => api<Site[]>(`/kitchen/sites${archived ? "?archived=1" : ""}`).then(setSites, (e: Error) => setError(e.message)),
    [archived],
  );
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <>
      <ScreenHeader kicker={company.name} title={t("sites.sites")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {!sites ? (
          <p>{t("sites.loading")}</p>
        ) : (
          <>
            {sites.map((s) => {
              const sub = s.archived ? t("sites.archived") : s.timeZone.replaceAll("_", " ");
              const days = openDays(s);
              const value = days === 0 ? t("sites.noHoursYet") : t("sites.openDays", { count: days });
              return edits ? (
                <LinkLine key={s.id} href={`#sites/${s.id}`} label={s.name} sub={sub} value={value} onOpen={() => go(`sites/${s.id}`)} />
              ) : (
                <Line key={s.id} label={s.name} sub={sub} value={value} />
              );
            })}
            {edits ? (
              <Actions>
                <Button onClick={() => go("sites/new")}>{t("sites.addASite")}</Button>
              </Actions>
            ) : null}
            <Check label={t("sites.showArchivedSites")} checked={archived} onChange={setArchived} />
          </>
        )}
      </Body>
    </>
  );
}

export function SiteForm({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [site, setSite] = useState<Site | null>(null);
  const [name, setName] = useState("");
  const [timeZone, setTimeZone] = useState(ownZone);
  const [number, setNumber] = useState("");
  const [hours, setHours] = useState<Record<Day, string>>(NO_HOURS);
  const [seeColleagues, setSeeColleagues] = useState(true);
  const [ready, setReady] = useState(id === null);
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (id === null) return;
    api<Site[]>("/kitchen/sites?archived=1").then(
      (all) => {
        const found = all.find((s) => s.id === id);
        if (!found) return setProblem({ message: t("sites.thatSiteIsntInTheList"), field: null });
        setSite(found);
        setName(found.name);
        setTimeZone(found.timeZone);
        setNumber(found.establishmentNumber ?? "");
        setHours(found.hours);
        setSeeColleagues(found.staffSeeColleagues !== false);
        setReady(true);
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [id]);

  async function send(body: unknown) {
    setBusy(true);
    setProblem(null);
    try {
      await api(id === null ? "/kitchen/sites" : `/kitchen/sites/${id}`, { method: id === null ? "POST" : "PATCH", body });
      go("sites");
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  const names = dayNames();
  const placed =
    problem?.field != null && ["name", "timeZone", "establishmentNumber", ...DAYS.map((d) => `hours.${d}`)].includes(problem.field);

  return (
    <>
      <ScreenHeader kicker={t("sites.sites")} title={id === null ? t("sites.newSite") : (site?.name ?? t("sites.site"))} />
      <Body>
        {problem && !placed ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {ready ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send({ name, timeZone, establishmentNumber: number, hours, staffSeeColleagues: seeColleagues });
            }}
          >
            <TextField label={t("sites.name")} value={name} onChange={setName} error={at("name")} />
            <SelectField
              label={t("sites.timeZone")}
              value={timeZone}
              onChange={setTimeZone}
              options={timeZones(timeZone).map((z) => ({ value: z, label: z.replaceAll("_", " ") }))}
              error={at("timeZone")}
            />
            <TextField
              label={t("sites.establishmentNumber")}
              value={number}
              onChange={setNumber}
              hint={t("sites.theNumberOfThisPlaceIn")}
              error={at("establishmentNumber")}
            />
            <h2 className="fc-h2">{t("sites.openingHours")}</h2>
            <p className="fc-muted">{t("sites.typeThePeriodsOfEachDay")}</p>
            {DAYS.map((d) => (
              <TextField
                key={d}
                label={names[d]}
                value={hours[d]}
                onChange={(v) => setHours((h) => ({ ...h, [d]: v }))}
                error={at(`hours.${d}`)}
              />
            ))}
            <h2 className="fc-h2">{t("sites.forStaff")}</h2>
            <Check
              label={t("sites.staffSeeColleagues")}
              hint={t("sites.staffSeeColleaguesHint")}
              checked={seeColleagues}
              onChange={setSeeColleagues}
            />
            <Actions>
              <Button type="submit" disabled={busy}>
                {t("sites.save")}
              </Button>
              {site ? (
                <Button variant="secondary" disabled={busy} onClick={() => void send({ archived: !site.archived })}>
                  {site.archived ? t("sites.bringBack") : t("sites.archive")}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => go("sites")}>
                {t("sites.back")}
              </Button>
            </Actions>
          </form>
        ) : !problem ? (
          <p>{t("sites.loading")}</p>
        ) : null}
      </Body>
    </>
  );
}
