import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, FilterChips, Line, LinkLine, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, plansRoster, problemOf, type ContractKind, type PeopleList, type Person, type Position, type Site } from "../api.ts";
import type { Company } from "../App.tsx";
import { addDays, dateName, dayName, hoursOf, monthName, today } from "../days.ts";
import { TwoTap } from "../form.tsx";
import {
  anchorOf,
  applyFilters,
  filtering,
  gridOf,
  loadFilters,
  loadSite,
  NO_FILTERS,
  pendingOf,
  saveFilters,
  saveSite,
  spanOf,
  stepOf,
  type Filters,
  type Holiday,
  type Shift,
  type Short,
  type Template,
  type View,
  type WeekHours,
} from "../roster.ts";
import { inTheWay, timesOf, type DayMark, type ShiftRequest, type TimeOff } from "../mine.ts";
import en from "../locales/en/roster.json";

const t = textsOf("shifts", en);
// The checks have a screen of their own; this is only the line that leads there.
const ChecksLine = lazy(() => import("./Checks.tsx").then((m) => ({ default: m.ChecksLine })));
// The month and the quarter are looked at now and then; they are fetched when first opened.
const RosterOverview = lazy(async () => ({ default: (await import("./RosterOverview.tsx")).RosterOverview }));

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
interface Loaded {
  shifts: Shift[];
  holidays: Holiday[];
  short: Short[];
  /** What people said about these days, their days off (asked or approved) and requests for open shifts. */
  marks: DayMark[];
  timeOff: TimeOff[];
  requests: ShiftRequest[];
  /** How many requests and days off wait for an answer, on any day. */
  waiting: number;
}

type TemplateView = "day" | "week" | "month";
/** Only a day, a week or a month can be kept as a template. */
const keptKind = (view: View): view is TemplateView => view === "day" || view === "week" || view === "month";
/** The words of each kind, as whole sentences (a text is never put together from pieces). */
const KEPT = {
  day: {
    summary: "roster.templatesDay",
    none: "roster.noTemplatesYetDay",
    planFirst: "roster.planADayFirst",
    name: "roster.templateNameDay",
    save: "roster.saveAsTemplateDay",
    saved: "roster.templateSavedDay",
  },
  week: {
    summary: "roster.templates",
    none: "roster.noTemplatesYet",
    planFirst: "roster.planAWeekFirst",
    name: "roster.templateName",
    save: "roster.saveAsTemplate",
    saved: "roster.templateSaved",
  },
  month: {
    summary: "roster.templatesMonth",
    none: "roster.noTemplatesYetMonth",
    planFirst: "roster.planAMonthFirst",
    name: "roster.templateNameMonth",
    save: "roster.saveAsTemplateMonth",
    saved: "roster.templateSavedMonth",
  },
} as const;

/**
 * The working roster of one site: a day, a week, a month or a quarter of shifts as the planners have them,
 * with what is waiting to be published. Planners add, change and publish here; someone who only reads gets
 * the same view without the buttons.
 */
export function Roster({ company, view, day, go }: { company: Company; view: View; day: string; go: (path: string) => void }) {
  const [base, setBase] = useState<Base | null>(null);
  const [siteId, setSiteId] = useState(loadSite);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [hours, setHours] = useState<WeekHours[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [filters, setFilters] = useState<Filters>(loadFilters);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  /** After a publish: how many Dimona lines are to file or change for the days just published. */
  const [dimonaTodo, setDimonaTodo] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const plans = plansRoster(company.role);
  const span = spanOf(view, day);
  const grid = gridOf(view, day);
  const byDay = view === "day" || view === "week";
  const { from, to } = span;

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

  const [version, setVersion] = useState(0);
  const load = useCallback(async () => {
    if (!base || !siteId) return;
    const site = encodeURIComponent(siteId);
    try {
      const [roster, week, kept] = await Promise.all([
        api<Loaded>(`/kitchen/roster?from=${grid.from}&to=${grid.to}&siteId=${site}`),
        byDay ? api<{ people: WeekHours[] }>(`/kitchen/roster/hours?day=${from}`) : { people: [] },
        keptKind(view) && plans
          ? api<{ templates: Template[] }>(`/kitchen/roster/templates?siteId=${site}&kind=${view}`)
          : { templates: [] },
      ]);
      setLoaded({
        shifts: roster.shifts,
        holidays: roster.holidays ?? [],
        short: roster.short ?? [],
        marks: roster.marks ?? [],
        timeOff: roster.timeOff ?? [],
        requests: roster.requests ?? [],
        waiting: roster.waiting ?? 0,
      });
      setHours(week.people);
      setTemplates(kept.templates);
      setError(null);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [base, siteId, grid.from, grid.to, from, byDay, view, plans]);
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
  const copiedText = (done: { copied: number; open: number }) => {
    const copied = t("roster.copied", { count: done.copied });
    return done.open === 0 ? copied : `${copied} ${t("roster.copiedOpen", { count: done.open })}`;
  };
  const publish = () =>
    act(async () => {
      setDimonaTodo(null);
      const done = await api<{ staffIds: string[] }>("/kitchen/roster/publish", { method: "POST", body: { siteId, from, to } });
      // What has to be declared now: a failure here changes nothing about the publish, so it is left out.
      if (done.staffIds.length > 0)
        await api<{ lines: { status: string; draft: boolean }[] }>(`/kitchen/dimona?from=${from}&to=${to}`).then(
          (r) => setDimonaTodo(r.lines.filter((l) => l.status !== "filed" && !l.draft).length),
          () => undefined,
        );
      return done.staffIds.length === 0 ? t("roster.publishedNobody") : t("roster.published", { count: done.staffIds.length });
    });
  const copyLastWeek = () =>
    act(async () => {
      const done = await api<{ copied: number; open: number }>("/kitchen/roster/copy-week", {
        method: "POST",
        body: { siteId, from: addDays(from, -7), to: from },
      });
      return done.copied === 0 ? t("roster.nothingToCopy") : copiedText(done);
    });
  const saveTemplate = () =>
    act(async () => {
      const made = await api<Template>("/kitchen/roster/templates", {
        method: "POST",
        body: { siteId, name: templateName, from, kind: view },
      });
      setTemplateName("");
      return t(KEPT[view as TemplateView].saved, { name: made.name });
    });
  const layTemplate = (id: string) =>
    act(async () =>
      copiedText(
        await api<{ copied: number; open: number }>(`/kitchen/roster/templates/${id}/use`, { method: "POST", body: { to: from } }),
      ),
    );
  const deleteTemplate = (tpl: Template) =>
    act(async () => {
      await api(`/kitchen/roster/templates/${tpl.id}`, { method: "DELETE" });
      return t("roster.templateDeleted", { name: tpl.name });
    });

  if (!base) {
    return (
      <>
        <ScreenHeader kicker={company.name} title={t("roster.roster")} />
        <Body>{error ? <Notice tone="error">{error}</Notice> : <p>{t("roster.loading")}</p>}</Body>
      </>
    );
  }
  const shifts = loaded?.shifts ?? null;
  const nameOf = new Map(base.people.map((p) => [p.id, p.name]));
  const positionOf = new Map(base.positions.map((p) => [p.id, p.name]));
  const who = (id: string | null) => (id === null ? t("roster.openShift") : (nameOf.get(id) ?? t("roster.someoneWhoLeft")));
  const shown = applyFilters(shifts ?? [], filters, base.people);
  // A month is shown in whole weeks; what is published is the month itself.
  const pending = pendingOf((shifts ?? []).filter((s) => s.day >= from && s.day <= to));
  const days = byDay ? Array.from({ length: view === "day" ? 1 : 7 }, (_, i) => addDays(from, i)) : [];
  const now = today();
  const hasKinds = base.people.some((p) => p.contract);
  const kinds = kindNames();
  const states: Record<Shift["state"], string> = {
    same: "",
    never: t("roster.notPublished"),
    changed: t("roster.changed"),
    removed: t("roster.takenOff"),
  };
  const views: Record<View, string> = {
    day: t("roster.day"),
    week: t("roster.week"),
    month: t("roster.month"),
    quarter: t("roster.quarter"),
  };
  const nowNames: Record<View, string> = {
    day: t("roster.today"),
    week: t("roster.thisWeek"),
    month: t("roster.thisMonth"),
    quarter: t("roster.thisQuarter"),
  };
  const heading =
    view === "day" ? dateName(day) : view === "month" ? monthName(from) : t("roster.fromTo", { from: dateName(from), to: dateName(to) });
  /** What people said about a day: who can't or would like to work, and who is off or asked to be. */
  const dayNotes = (d: string): { text: string; away: boolean }[] => {
    if (!loaded) return [];
    const said = (kind: DayMark["kind"]) =>
      loaded.marks
        .filter((m) => m.day === d && m.kind === kind)
        .map((m) =>
          m.startMin === null || m.endMin === null
            ? who(m.staffId)
            : t("roster.nameTimes", { name: who(m.staffId), times: timesOf(m as { startMin: number; endMin: number }) }),
        )
        .join(", ");
    const off = (status: TimeOff["status"]) =>
      loaded.timeOff
        .filter((r) => r.status === status && r.from <= d && d <= r.to)
        .map((r) => who(r.staffId))
        .join(", ");
    // Who is away (approved time off, or said they can't work) is drawn apart from what people would like.
    return [
      { text: off("approved") && t("roster.dayOff", { names: off("approved") }), away: true },
      { text: said("unavailable") && t("roster.cantWork", { names: said("unavailable") }), away: true },
      { text: off("asked") && t("roster.askedOff", { names: off("asked") }), away: false },
      { text: said("available") && t("roster.canWork", { names: said("available") }), away: false },
    ].filter((x) => !!x.text);
  };
  /** A planned shift for someone who said they can't work then: the planner knows, and the shift says so. */
  const clashes = (s: Shift) =>
    s.staffId !== null &&
    (loaded?.marks ?? []).some(
      (m) => m.staffId === s.staffId && m.day === s.day && inTheWay(m, { startMin: s.startMin, endMin: s.endMin }),
    );
  const waitingCount = loaded?.waiting ?? 0;
  const weekIsEmpty = view === "week" && shifts !== null && shifts.every((s) => s.state === "removed");
  // A day, a week or a month can be kept as a template and laid over an empty one of the same kind.
  const spanIsEmpty =
    keptKind(view) && shifts !== null && shifts.filter((s) => s.day >= from && s.day <= to).every((s) => s.state === "removed");

  return (
    <>
      <ScreenHeader kicker={company.name} title={t("roster.roster")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {said ? <Notice>{said}</Notice> : null}
        {dimonaTodo ? (
          <>
            <Notice>{t("roster.dimonaAfterPublish", { count: dimonaTodo })}</Notice>
            <Actions>
              <Button variant="secondary" onClick={() => go(`dimona/${from}`)}>
                {t("roster.openDimona")}
              </Button>
            </Actions>
          </>
        ) : null}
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
                    setLoaded(null);
                  }}
                  options={base.sites.map((s) => ({ value: s.id, label: s.name }))}
                />
              ) : null}
              <FilterChips<View>
                label={t("roster.view")}
                value={view}
                onChange={(v) => go(`roster/${v}/${anchorOf(view, day, now)}`)}
                options={(["day", "week", "month", "quarter"] as const).map((v) => ({ value: v, label: views[v] }))}
              />
              <div className="sh-steps">
                <Button variant="secondary" onClick={() => go(`roster/${view}/${stepOf(view, day, -1)}`)}>
                  {t("roster.earlier")}
                </Button>
                <Button variant="secondary" onClick={() => go(`roster/${view}/${now}`)}>
                  {nowNames[view]}
                </Button>
                <Button variant="secondary" onClick={() => go(`roster/${view}/${stepOf(view, day, 1)}`)}>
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

            <h2 className="fc-h2">{heading}</h2>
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

            {!loaded || !shifts ? (
              <p>{t("roster.loading")}</p>
            ) : !byDay ? (
              <Suspense fallback={<p>{t("roster.loading")}</p>}>
                <RosterOverview
                  view={view}
                  span={span}
                  grid={grid}
                  shifts={shown}
                  holidays={loaded.holidays}
                  short={loaded.short}
                  now={now}
                  go={go}
                />
              </Suspense>
            ) : (
              <div className={view === "week" ? "sh-week" : "sh-week sh-week--day"}>
                {days.map((d) => {
                  const list = shown.filter((s) => s.day === d);
                  const hidden = shifts.some((s) => s.day === d) && list.length === 0;
                  const holiday = loaded.holidays.find((h) => h.day === d);
                  return (
                    <section key={d} className={d === now ? "sh-daycol sh-daycol--today" : "sh-daycol"} aria-label={dayName(d)}>
                      <h3 className="sh-daycol__name">{dayName(d)}</h3>
                      {holiday ? <p className="sh-mark">{holiday.name}</p> : null}
                      {loaded.short
                        .filter((x) => x.day === d)
                        .map((x) => (
                          <p key={x.positionId} className="sh-mark sh-mark--short">
                            {t("roster.shortOf", { position: positionOf.get(x.positionId) ?? "", planned: x.planned, needed: x.needed })}
                          </p>
                        ))}
                      {dayNotes(d).map((line) => (
                        <p key={line.text} className={line.away ? "sh-mark sh-mark--away" : "sh-mark sh-mark--said"}>
                          {line.text}
                        </p>
                      ))}
                      {list.length === 0 ? <p className="fc-muted">{hidden ? t("roster.noShiftsFit") : t("roster.noShifts")}</p> : null}
                      {list.map((s) => {
                        const label = `${s.start}–${s.end}`;
                        const position = s.positionId ? positionOf.get(s.positionId) : null;
                        const asking = loaded.requests.filter((r) => r.shiftId === s.id).length;
                        const sub = [who(s.staffId), position, s.note, asking > 0 ? t("roster.asking", { count: asking }) : null]
                          .filter(Boolean)
                          .join(" · ");
                        const clash = clashes(s);
                        const status = s.state === "same" && !clash ? {} : { status: "attention" as const };
                        const note = [states[s.state], clash ? t("roster.saidCantWork") : ""].filter(Boolean).join(" · ");
                        return plans ? (
                          <LinkLine
                            key={s.id}
                            href={`#roster/shift/${s.id}`}
                            label={label}
                            sub={sub}
                            value={note}
                            {...status}
                            onOpen={() => go(`roster/shift/${s.id}`)}
                          />
                        ) : (
                          <Line key={s.id} label={label} sub={sub} value={note} {...status} />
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

            {byDay && hours.length > 0 ? (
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

            {plans && keptKind(view) && shifts ? (
              <details className="sh-filters sh-noprint">
                <summary>{t(KEPT[view].summary)}</summary>
                {templates.length === 0 ? <p className="fc-muted">{t(KEPT[view].none)}</p> : null}
                {templates.map((tpl) => (
                  <div key={tpl.id} className="sh-template">
                    <Line label={tpl.name} value={t("roster.shifts", { count: tpl.shifts })} />
                    <div className="fc-row">
                      {spanIsEmpty ? (
                        <Button variant="secondary" disabled={busy} onClick={() => void layTemplate(tpl.id)}>
                          {t("roster.useTemplate", { name: tpl.name })}
                        </Button>
                      ) : null}
                      <TwoTap again={t("roster.yesDeleteTemplate", { name: tpl.name })} onConfirm={() => void deleteTemplate(tpl)}>
                        {t("roster.deleteTemplate", { name: tpl.name })}
                      </TwoTap>
                    </div>
                  </div>
                ))}
                {spanIsEmpty ? (
                  templates.length > 0 ? null : (
                    <p className="fc-muted">{t(KEPT[view].planFirst)}</p>
                  )
                ) : (
                  <>
                    <TextField label={t(KEPT[view].name)} value={templateName} onChange={setTemplateName} />
                    <Button variant="secondary" disabled={busy} onClick={() => void saveTemplate()}>
                      {t(KEPT[view].save)}
                    </Button>
                  </>
                )}
              </details>
            ) : null}

            <div className="sh-noprint">
              <Actions>
                {plans && weekIsEmpty ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void copyLastWeek()}>
                    {t("roster.copyLastWeek")}
                  </Button>
                ) : null}
                {plans ? (
                  <Button variant="secondary" onClick={() => go("roster/asks")}>
                    {waitingCount > 0 ? t("roster.requestsWaiting", { count: waitingCount }) : t("roster.requests")}
                  </Button>
                ) : null}
                {siteId ? (
                  <Suspense fallback={null}>
                    <ChecksLine from={from} to={to} siteId={siteId} version={version} go={go} />
                  </Suspense>
                ) : null}
                {plans ? (
                  <Button variant="secondary" onClick={() => go("roster/needs")}>
                    {t("roster.staffingNeeds")}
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
