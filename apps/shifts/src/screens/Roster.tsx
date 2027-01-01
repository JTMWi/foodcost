import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  Actions,
  EmptyState,
  Arranged,
  Body,
  Button,
  FilterChips,
  Line,
  LinkLine,
  Notice,
  ScreenHeader,
  SelectField,
  textsOf,
  type PagePart,
} from "@foodcost/ui";
import {
  api,
  plansRoster,
  problemOf,
  seesLabour,
  type ContractKind,
  type PeopleList,
  type Person,
  type Position,
  type Site,
  type TeamView,
} from "../api.ts";
import type { Company } from "../App.tsx";
import { addDays, dateName, dayName, hoursOf, monthName, today } from "../days.ts";
import { TwoTap } from "../form.tsx";
import type * as Move from "../move.tsx";
import type { Change, Drop, Moving } from "../move.tsx";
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
import type { TemplateSaved } from "./Templates.tsx";
import en from "../locales/en/roster.json";

const t = textsOf("shifts", en);
// The checks have a screen of their own; this is only the line that leads there.
// Keeping and laying templates is for planners and is opened now and then.
const TemplatesPanel = lazy(() => import("./Templates.tsx").then((m) => ({ default: m.TemplatesPanel })));
const ChecksLine = lazy(() => import("./Checks.tsx").then((m) => ({ default: m.ChecksLine })));
// The month and the quarter are looked at now and then; they are fetched when first opened.
/** Moving a shift by hand is fetched once the roster is there: the grips appear a moment after the shifts. */
type Mover = typeof Move;
const LabourLine = lazy(() => import("./Labour.tsx").then((m) => ({ default: m.LabourLine })));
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

/** Only a day, a week or a month can be kept as a template. */
const keptKind = (view: View): view is "day" | "week" | "month" => view === "day" || view === "week" || view === "month";

/**
 * The working roster of one site: a day, a week, a month or a quarter of shifts as the planners have them,
 * with what is waiting to be published. Planners add, change and publish here; someone who only reads gets
 * the same view without the buttons.
 */
export function Roster({
  company,
  view,
  day,
  go,
  dimona = true,
}: {
  company: Company;
  view: View;
  day: string;
  go: (path: string) => void;
  /** False when the business hides the Dimona list: a publish then says nothing about declarations. */
  dimona?: boolean;
}) {
  const [base, setBase] = useState<Base | null>(null);
  const [siteId, setSiteId] = useState(loadSite);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [hours, setHours] = useState<WeekHours[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [filters, setFilters] = useState<Filters>(loadFilters);
  /** The people under the signed-in person, for the "My team" filter. */
  const [team, setTeam] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api<TeamView>("/kitchen/my/team").then(
      (v) => setTeam(v.team),
      () => setTeam([]),
    );
  }, []);
  const [error, setError] = useState<string | null>(null);
  // The shifts a check stops from being published, as the checks line found them: marked where they are on the roster.
  const [blockedShifts, setBlockedShifts] = useState<string[]>([]);
  const [said, setSaid] = useState<string | null>(null);
  /** After a publish: how many Dimona lines are to file or change for the days just published. */
  const [dimonaTodo, setDimonaTodo] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  /** The shift that is being moved: dragged, or picked up to be put down with a button. */
  const [moving, setMoving] = useState<Moving | null>(null);
  const [mover, setMover] = useState<Mover | null>(null);
  /** The place a dragged shift is over. */
  const [over, setOver] = useState<string | null>(null);
  /** What puts the last move back. */
  const [undo, setUndo] = useState<{ id: string; back: Change } | null>(null);
  /** The shift whose handle gets the focus back once the roster is drawn again. */
  const refocus = useRef<string | null>(null);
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

  useEffect(() => {
    // Without it the roster is as it was before: every shift still opens its form.
    if (plans)
      void import("../move.tsx").then(
        (m) => setMover(m),
        () => undefined,
      );
  }, [plans]);
  useEffect(() => {
    // After a move or a cancel the keyboard is where it was: on the shift's handle.
    // A moved shift is drawn anew in its new place, so this waits until the roster was read again.
    if (moving || busy || !refocus.current) return;
    document.querySelector<HTMLElement>(`[data-move="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [moving, loaded, busy]);

  function filter(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    saveFilters(next);
  }
  /** Does it, shows what it says or what went wrong, and answers whether it worked. */
  async function act(run: () => Promise<string>): Promise<boolean> {
    setBusy(true);
    setSaid(null);
    setError(null);
    setUndo(null);
    try {
      setSaid(await run());
      await load();
      return true;
    } catch (e) {
      setError(problemOf(e).message);
      return false;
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
      if (dimona && done.staffIds.length > 0)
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
  const saveTemplate = (name: string, saved: TemplateSaved) =>
    act(async () => {
      const made = await api<Template>("/kitchen/roster/templates", {
        method: "POST",
        body: { siteId, name, from, kind: view },
      });
      return t(saved, { name: made.name });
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
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : (
            <p>{t("roster.loading")}</p>
          )}
        </Body>
      </>
    );
  }
  const shifts = loaded?.shifts ?? null;
  const nameOf = new Map(base.people.map((p) => [p.id, p.name]));
  const positionOf = new Map(base.positions.map((p) => [p.id, p.name]));
  const colourOf = new Map(base.positions.map((p) => [p.id, p.color]));
  const who = (id: string | null) => (id === null ? t("roster.openShift") : (nameOf.get(id) ?? t("roster.someoneWhoLeft")));
  const shown = applyFilters(shifts ?? [], filters, base.people, new Set(team.map((p) => p.id)));
  // A month is shown in whole weeks; what is published is the month itself.
  const pending = pendingOf((shifts ?? []).filter((s) => s.day >= from && s.day <= to));
  const days = byDay ? Array.from({ length: view === "day" ? 1 : 7 }, (_, i) => addDays(from, i)) : [];
  const now = today();
  const hasKinds = base.people.some((p) => p.contract);
  const kinds = kindNames();
  const states: Record<Shift["state"], string> = {
    same: "",
    never: "",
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
  /** Lets a held shift go on a day or a person; where it already is, or nowhere, changes nothing. */
  function moveTo(shift: Shift, drop: Drop | null) {
    setMoving(null);
    setOver(null);
    refocus.current = shift.id;
    const moved = drop && mover ? mover.changeOf(shift, drop) : null;
    if (!moved || !mover) return;
    void act(async () => {
      const told = await mover.sendMove(shift, moved.change, who);
      setUndo({ id: shift.id, back: moved.back });
      return told;
    });
  }
  const undoMove = () => {
    if (!undo || !mover) return;
    const { id, back } = undo;
    refocus.current = id;
    void act(() => mover.sendBack(id, back));
  };
  const cancelMove = () => {
    if (moving) refocus.current = moving.shift.id;
    setMoving(null);
    setOver(null);
  };
  const places = { over, busy, onDrop: (drop: Drop) => moving && moveTo(moving.shift, drop), onCancel: cancelMove };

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

  // The site, the view and the filters go to the page part by name: the business's template says where they stand.
  const tools: PagePart[] =
    base.sites.length > 0
      ? [
          {
            block: "filterRow",
            node: (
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
                <details className="sh-filters">
                  <summary>{filtering(filters) ? t("roster.filtersOn") : t("roster.filters")}</summary>
                  <SelectField
                    label={t("roster.position")}
                    value={filters.positionId}
                    onChange={(positionId) => filter({ positionId })}
                    options={[
                      { value: "", label: t("roster.allPositions") },
                      ...base.positions.map((p) => ({ value: p.id, label: p.name })),
                    ]}
                  />
                  <SelectField
                    label={t("roster.person")}
                    value={filters.who}
                    onChange={(id) => filter({ who: id })}
                    options={[
                      { value: "", label: t("roster.everyone") },
                      { value: "open", label: t("roster.openShifts") },
                      ...(team.length > 0 ? [{ value: "team", label: t("roster.myTeam") }] : []),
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
            ),
          },
        ]
      : [];

  return (
    <>
      <ScreenHeader
        kicker={company.name}
        title={t("roster.roster")}
        {...(base.sites.length > 0
          ? {
              // What a planner reaches for all the time stays at the top while the roster scrolls.
              actionMenu: (
                <>
                  <Button variant="secondary" onClick={() => go(`roster/${view}/${stepOf(view, day, -1)}`)}>
                    {t("roster.earlier")}
                  </Button>
                  <Button variant="secondary" onClick={() => go(`roster/${view}/${now}`)}>
                    {nowNames[view]}
                  </Button>
                  <Button variant="secondary" onClick={() => go(`roster/${view}/${stepOf(view, day, 1)}`)}>
                    {t("roster.later")}
                  </Button>
                  {plans && pending.total > 0 ? (
                    <TwoTap main again={t("roster.yesTellStaffNow")} onConfirm={() => void publish()}>
                      {t("roster.publish")}
                    </TwoTap>
                  ) : null}
                  {siteId ? (
                    <Suspense fallback={null}>
                      <ChecksLine from={from} to={to} siteId={siteId} version={version} go={go} onBlocked={setBlockedShifts} />
                    </Suspense>
                  ) : null}
                </>
              ),
            }
          : {})}
      />
      <Arranged kind="staff" page="list" parts={tools}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        {undo && said && mover ? <mover.UndoMove busy={busy} onUndo={undoMove} /> : null}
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
              </div>
            ) : null}

            {byDay && seesLabour(company.role) && siteId ? (
              <Suspense fallback={null}>
                <LabourLine siteId={siteId} day={from} currency={company.currency} refresh={version} perDay={view === "week"} />
              </Suspense>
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
                  const dayKey = `day:${d}`;
                  const target = moving !== null && moving.shift.day !== d;
                  const classes = ["sh-daycol", d === now ? "sh-daycol--today" : "", target && over === dayKey ? "sh-daycol--over" : ""];
                  return (
                    <section
                      key={d}
                      className={classes.filter(Boolean).join(" ")}
                      aria-label={dayName(d)}
                      {...(target ? { "data-drop": dayKey } : {})}
                    >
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
                      {list.length === 0 ? <EmptyState>{hidden ? t("roster.noShiftsFit") : t("roster.noShifts")}</EmptyState> : null}
                      {list.map((s) => {
                        const label = `${s.start}–${s.end}`;
                        const position = s.positionId ? positionOf.get(s.positionId) : null;
                        const asking = loaded.requests.filter((r) => r.shiftId === s.id).length;
                        const sub = [who(s.staffId), position, s.note, asking > 0 ? t("roster.asking", { count: asking }) : null]
                          .filter(Boolean)
                          .join(" · ");
                        const clash = clashes(s);
                        const stopped = blockedShifts.includes(s.id);
                        const status = s.state === "same" && !clash && !stopped ? {} : { status: "attention" as const };
                        const note = [stopped ? t("roster.blockedByCheck") : "", states[s.state], clash ? t("roster.saidCantWork") : ""]
                          .filter(Boolean)
                          .join(" · ");
                        // The position's colour is the shift's edge; the edge is dashed while staff were not told about the shift
                        // as it is now. A new shift says so by that edge alone, with the words kept for whoever can't see it.
                        const colour = s.positionId ? colourOf.get(s.positionId) : undefined;
                        const edge = ["sh-shift", colour ? `sh-pos--${colour}` : "", s.state === "same" ? "" : "sh-shift--draft"]
                          .filter(Boolean)
                          .join(" ");
                        const value =
                          s.state === "never" ? (
                            <>
                              {note}
                              <span className="fc-visually-hidden">
                                {note ? ` · ${t("roster.notPublished")}` : t("roster.notPublished")}
                              </span>
                            </>
                          ) : (
                            note
                          );
                        const link = (
                          <LinkLine
                            href={`#roster/shift/${s.id}`}
                            label={label}
                            sub={sub}
                            value={value}
                            {...status}
                            onOpen={() => go(`roster/shift/${s.id}`)}
                          />
                        );
                        // A shift that was taken off is put back first; it has nothing to move.
                        if (mover && s.state !== "removed") {
                          const picked = moving?.shift.id === s.id;
                          return (
                            <div key={s.id} className={`${edge} ${picked ? "sh-shiftrow sh-shiftrow--moving" : "sh-shiftrow"}`}>
                              {link}
                              <mover.MoveHandle
                                id={s.id}
                                who={who(s.staffId)}
                                times={label}
                                picked={picked}
                                onPick={() => (picked ? cancelMove() : setMoving({ shift: s, dragged: false }))}
                                drag={{
                                  start: () => setMoving({ shift: s, dragged: true }),
                                  over: setOver,
                                  drop: (key) => moveTo(s, mover.dropOf(key)),
                                }}
                              />
                            </div>
                          );
                        }
                        return (
                          <div key={s.id} className={edge}>
                            {plans ? link : <Line label={label} sub={sub} value={value} {...status} />}
                          </div>
                        );
                      })}
                      {moving && mover ? (
                        <mover.DayPlace day={d} moving={moving} {...places} />
                      ) : plans ? (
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

            {moving && mover ? (
              <mover.MoveBar moving={moving} view={view} role={company.role} people={base.people} who={who} {...places} />
            ) : null}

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
              <Suspense fallback={null}>
                <TemplatesPanel
                  view={view}
                  templates={templates}
                  spanIsEmpty={spanIsEmpty}
                  busy={busy}
                  onLay={(id) => void layTemplate(id)}
                  onDelete={(tpl) => void deleteTemplate(tpl)}
                  onSave={saveTemplate}
                />
              </Suspense>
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
                {plans ? (
                  <Button variant="secondary" onClick={() => go(`roster/free/${from}`)}>
                    {t("roster.free")}
                  </Button>
                ) : null}
                {plans ? (
                  <Button variant="secondary" onClick={() => go("roster/announcements")}>
                    {t("roster.announcements")}
                  </Button>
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
      </Arranged>
    </>
  );
}
