import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, FilterChips, Line, LinkLine, Notice, ScreenHeader, SelectField, textsOf } from "@foodcost/ui";
import { api, plansRoster, problemOf, type ContractKind, type PeopleList, type Person, type Position, type Site } from "../api.ts";
import type { Company } from "../App.tsx";
import { addDays, dateName, dayName, hoursOf, mondayOf, today } from "../days.ts";
import { TwoTap } from "../form.tsx";
import {
  applyFilters,
  filtering,
  loadFilters,
  loadSite,
  NO_FILTERS,
  pendingOf,
  saveFilters,
  saveSite,
  type Filters,
  type Shift,
  type View,
  type WeekHours,
} from "../roster.ts";
import en from "../locales/en/roster.json";

const t = textsOf("shifts", en);

/** 930 minutes as "15 h 30". */
export function hoursText(minutes: number): string {
  const h = hoursOf(minutes);
  return h.minutes === 0
    ? t("roster.hours", { hours: h.hours })
    : t("roster.hoursMinutes", { hours: h.hours, minutes: String(h.minutes).padStart(2, "0") });
}
const KINDS: ContractKind[] = ["fixed", "student", "flexi", "extra"];
const kindNames = (): Record<ContractKind, string> => ({
  fixed: t("roster.fixed"),
  student: t("roster.student"),
  flexi: t("roster.flexi"),
  extra: t("roster.extra"),
});

interface Base {
  sites: Site[];
  positions: Position[];
  people: Person[];
}

/**
 * The working roster of one site: a week, or one day, of shifts as the planners have them, with what is waiting
 * to be published. Planners add, change and publish here; someone who only reads gets the same view without the buttons.
 */
export function Roster({ company, view, day, go }: { company: Company; view: View; day: string; go: (path: string) => void }) {
  const [base, setBase] = useState<Base | null>(null);
  const [siteId, setSiteId] = useState(loadSite);
  const [shifts, setShifts] = useState<Shift[] | null>(null);
  const [hours, setHours] = useState<WeekHours[]>([]);
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const plans = plansRoster(company.role);
  const from = view === "day" ? day : mondayOf(day);
  const to = view === "day" ? day : addDays(from, 6);

  useEffect(() => {
    Promise.all([api<Site[]>("/kitchen/sites"), api<Position[]>("/kitchen/positions"), api<PeopleList>("/kitchen/people")]).then(
      ([sites, positions, people]) => {
        setBase({ sites, positions, people: people.people });
        // The site this device showed last, when it still exists.
        setSiteId((kept) => (sites.some((s) => s.id === kept) ? kept : (sites[0]?.id ?? "")));
      },
      (e: unknown) => setError(problemOf(e).message),
    );
  }, []);

  const load = useCallback(async () => {
    if (!base || !siteId) return;
    try {
      const [roster, week] = await Promise.all([
        api<{ shifts: Shift[] }>(`/kitchen/roster?from=${from}&to=${to}&siteId=${encodeURIComponent(siteId)}`),
        api<{ people: WeekHours[] }>(`/kitchen/roster/hours?day=${from}`),
      ]);
      setShifts(roster.shifts);
      setHours(week.people);
      setError(null);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [base, siteId, from, to]);
  useEffect(() => {
    void load();
  }, [load]);

  function filter(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    saveFilters(next);
  }
  async function act(run: () => Promise<string>) {
    setBusy(true);
    setSaid(null);
    setError(null);
    try {
      setSaid(await run());
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const publish = () =>
    act(async () => {
      const done = await api<{ staffIds: string[] }>("/kitchen/roster/publish", { method: "POST", body: { siteId, from, to } });
      return done.staffIds.length === 0 ? t("roster.publishedNobody") : t("roster.published", { count: done.staffIds.length });
    });
  const copyLastWeek = () =>
    act(async () => {
      const done = await api<{ copied: number; open: number }>("/kitchen/roster/copy-week", {
        method: "POST",
        body: { siteId, from: addDays(from, -7), to: from },
      });
      if (done.copied === 0) return t("roster.nothingToCopy");
      const copied = t("roster.copied", { count: done.copied });
      return done.open === 0 ? copied : `${copied} ${t("roster.copiedOpen", { count: done.open })}`;
    });

  if (!base) {
    return (
      <>
        <ScreenHeader kicker={company.name} title={t("roster.roster")} />
        <Body>{error ? <Notice tone="error">{error}</Notice> : <p>{t("roster.loading")}</p>}</Body>
      </>
    );
  }
  const nameOf = new Map(base.people.map((p) => [p.id, p.name]));
  const positionOf = new Map(base.positions.map((p) => [p.id, p.name]));
  const who = (id: string | null) => (id === null ? t("roster.openShift") : (nameOf.get(id) ?? t("roster.someoneWhoLeft")));
  const shown = applyFilters(shifts ?? [], filters, base.people);
  const pending = pendingOf(shifts ?? []);
  const days = view === "day" ? [day] : Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const step = view === "day" ? 1 : 7;
  const now = today();
  const hasKinds = base.people.some((p) => p.contract);
  const kinds = kindNames();
  const states: Record<Shift["state"], string> = {
    same: "",
    never: t("roster.notPublished"),
    changed: t("roster.changed"),
    removed: t("roster.takenOff"),
  };

  return (
    <>
      <ScreenHeader kicker={company.name} title={t("roster.roster")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {said ? <Notice>{said}</Notice> : null}
        {base.sites.length === 0 ? (
          <p>{t("roster.addASiteFirst")}</p>
        ) : (
          <>
            <div className="sh-tools sh-noprint">
              {base.sites.length > 1 ? (
                <SelectField
                  label={t("roster.site")}
                  value={siteId}
                  onChange={(id) => {
                    setSiteId(id);
                    saveSite(id);
                    setShifts(null);
                  }}
                  options={base.sites.map((s) => ({ value: s.id, label: s.name }))}
                />
              ) : null}
              <FilterChips<View>
                label={t("roster.view")}
                value={view}
                onChange={(v) => go(`roster/${v}/${v === "day" ? (now >= from && now <= to ? now : from) : mondayOf(day)}`)}
                options={[
                  { value: "week", label: t("roster.week") },
                  { value: "day", label: t("roster.day") },
                ]}
              />
              <div className="sh-steps">
                <Button variant="secondary" onClick={() => go(`roster/${view}/${addDays(from, -step)}`)}>
                  {t("roster.earlier")}
                </Button>
                <Button variant="secondary" onClick={() => go(`roster/${view}/${view === "day" ? now : mondayOf(now)}`)}>
                  {view === "day" ? t("roster.today") : t("roster.thisWeek")}
                </Button>
                <Button variant="secondary" onClick={() => go(`roster/${view}/${addDays(from, step)}`)}>
                  {t("roster.later")}
                </Button>
              </div>
              <details className="sh-filters">
                <summary>{filtering(filters) ? t("roster.filtersOn") : t("roster.filters")}</summary>
                <SelectField
                  label={t("roster.position")}
                  value={filters.positionId}
                  onChange={(positionId) => filter({ positionId })}
                  options={[{ value: "", label: t("roster.allPositions") }, ...base.positions.map((p) => ({ value: p.id, label: p.name }))]}
                />
                <SelectField
                  label={t("roster.person")}
                  value={filters.who}
                  onChange={(id) => filter({ who: id })}
                  options={[
                    { value: "", label: t("roster.everyone") },
                    { value: "open", label: t("roster.openShifts") },
                    ...base.people.map((p) => ({ value: p.id, label: p.name })),
                  ]}
                />
                {hasKinds ? (
                  <SelectField<Filters["kind"]>
                    label={t("roster.contract")}
                    value={filters.kind}
                    onChange={(kind) => filter({ kind })}
                    options={[{ value: "", label: t("roster.allContracts") }, ...KINDS.map((k) => ({ value: k, label: kinds[k] }))]}
                  />
                ) : null}
                <SelectField<Filters["repeat"]>
                  label={t("roster.repeating")}
                  value={filters.repeat}
                  onChange={(repeat) => filter({ repeat })}
                  options={[
                    { value: "", label: t("roster.both") },
                    { value: "once", label: t("roster.oneOff") },
                    { value: "repeat", label: t("roster.repeatingShifts") },
                  ]}
                />
                {filtering(filters) ? (
                  <Button variant="secondary" onClick={() => filter(NO_FILTERS)}>
                    {t("roster.clearFilters")}
                  </Button>
                ) : null}
              </details>
            </div>

            <h2 className="fc-h2">{view === "day" ? dateName(day) : t("roster.fromTo", { from: dateName(from), to: dateName(to) })}</h2>
            {pending.total > 0 ? (
              <div className="sh-noprint">
                <Notice>
                  {t(plans ? "roster.waiting" : "roster.waitingForPlanner", {
                    new: pending.new,
                    changed: pending.changed,
                    removed: pending.removed,
                  })}
                </Notice>
                {plans ? (
                  <Actions>
                    <TwoTap again={t("roster.yesTellStaffNow")} onConfirm={() => void publish()}>
                      {t("roster.publish")}
                    </TwoTap>
                  </Actions>
                ) : null}
              </div>
            ) : null}

            {!shifts ? (
              <p>{t("roster.loading")}</p>
            ) : (
              <div className={view === "week" ? "sh-week" : "sh-week sh-week--day"}>
                {days.map((d) => {
                  const list = shown.filter((s) => s.day === d);
                  const hidden = shifts.some((s) => s.day === d) && list.length === 0;
                  return (
                    <section key={d} className={d === now ? "sh-daycol sh-daycol--today" : "sh-daycol"} aria-label={dayName(d)}>
                      <h3 className="sh-daycol__name">{dayName(d)}</h3>
                      {list.length === 0 ? <p className="fc-muted">{hidden ? t("roster.noShiftsFit") : t("roster.noShifts")}</p> : null}
                      {list.map((s) => {
                        const label = `${s.start}–${s.end}`;
                        const position = s.positionId ? positionOf.get(s.positionId) : null;
                        const sub = [who(s.staffId), position, s.note].filter(Boolean).join(" · ");
                        const status = s.state === "same" ? {} : { status: "attention" as const };
                        return plans ? (
                          <LinkLine
                            key={s.id}
                            href={`#roster/shift/${s.id}`}
                            label={label}
                            sub={sub}
                            value={states[s.state]}
                            {...status}
                            onOpen={() => go(`roster/shift/${s.id}`)}
                          />
                        ) : (
                          <Line key={s.id} label={label} sub={sub} value={states[s.state]} {...status} />
                        );
                      })}
                      {plans ? (
                        <a
                          className="sh-add sh-noprint"
                          aria-label={t("roster.addAShiftOn", { day: dayName(d) })}
                          href={`#roster/shift/new/${d}`}
                          onClick={(e) => {
                            e.preventDefault();
                            go(`roster/shift/new/${d}`);
                          }}
                        >
                          {t("roster.addAShift")}
                        </a>
                      ) : null}
                    </section>
                  );
                })}
              </div>
            )}

            {hours.length > 0 ? (
              <>
                <h2 className="fc-h2">{t("roster.hoursThisWeek")}</h2>
                <p className="fc-muted">{t("roster.hoursEverySite")}</p>
                {[...hours]
                  .sort((a, b) => who(a.staffId).localeCompare(who(b.staffId)))
                  .map((h) => {
                    const over = h.overMinutes ?? 0;
                    const contract =
                      h.contractMinutes === null
                        ? plans
                          ? t("roster.noContractHours")
                          : t("roster.shifts", { count: h.shifts })
                        : over > 0
                          ? t("roster.overContract", { hours: hoursText(h.contractMinutes), over: hoursText(over) })
                          : t("roster.ofContract", { hours: hoursText(h.contractMinutes) });
                    return (
                      <Line
                        key={h.staffId}
                        label={who(h.staffId)}
                        sub={contract}
                        value={hoursText(h.minutes)}
                        {...(over > 0 ? { status: "attention" as const } : {})}
                      />
                    );
                  })}
              </>
            ) : null}

            <div className="sh-noprint">
              <Actions>
                {plans && view === "week" && shifts?.length === 0 ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void copyLastWeek()}>
                    {t("roster.copyLastWeek")}
                  </Button>
                ) : null}
                <Button variant="secondary" onClick={() => window.print()}>
                  {t("roster.print")}
                </Button>
              </Actions>
            </div>
          </>
        )}
      </Body>
    </>
  );
}
