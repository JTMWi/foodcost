import { lazy, Suspense, useEffect, useState } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  ToggleChips,
  plansForPositions,
  plansPosition,
  plansSite,
  textsOf,
} from "@foodcost/ui";
import { api, plansRoster, problemOf, type PeopleList, type Person, type Position, type Site } from "../api.ts";
import { addDays, dayName, mondayOf, weekdayName, yearAfter } from "../days.ts";
import { Check, TwoTap } from "../form.tsx";
import { loadSite, type Shift } from "../roster.ts";
import { inTheWayOf, type Availability } from "../mine.ts";
import en from "../locales/en/shift.json";

const t = textsOf("shifts", en);
// The tasks add-on: its field is fetched only when the add-on is on and the form is opened.
const ShiftTasks = lazy(() => import("./ShiftTasks.tsx").then((m) => ({ default: m.ShiftTasks })));

/** How a new shift repeats, as one choice: "" not at all, else every-interval. */
const REPEATS = ["", "week-1", "week-2", "week-3", "week-4", "month-1", "month-2"] as const;
type RepeatChoice = (typeof REPEATS)[number];
const repeatNames = (): Record<RepeatChoice, string> => ({
  "": t("shift.doesntRepeat"),
  "week-1": t("shift.everyWeek"),
  "week-2": t("shift.everyWeeks", { count: 2 }),
  "week-3": t("shift.everyWeeks", { count: 3 }),
  "week-4": t("shift.everyWeeks", { count: 4 }),
  "month-1": t("shift.everyMonth"),
  "month-2": t("shift.everyMonths", { count: 2 }),
});
type Scope = "one" | "following" | "all";
const FIELDS = [
  "siteId",
  "day",
  "start",
  "end",
  "breakMinutes",
  "positionId",
  "staffId",
  "staffIds",
  "note",
  "hideEnd",
  "available",
  "repeat.every",
  "repeat.interval",
  "repeat.until",
  "repeat.count",
  "repeat.weekdays",
  "scope",
];
/** A shift from a saved day: what picking it fills in. */
interface Pick {
  key: string;
  label: string;
  start: string;
  end: string;
  positionId: string | null;
  breakMin: number;
  hideEnd: boolean;
  available: boolean;
}
interface Item {
  offset: number;
  position_id: string | null;
  start_min: number;
  end_min: number;
  break_min: number;
  hide_end?: number;
  available?: number;
}

/** One shift: a new one on a day, or a planned one to change, copy, take off or put back. */
export function ShiftForm({
  id,
  day,
  go,
  role = "owner",
  tasksOn = false,
}: {
  id: string | null;
  day: string;
  go: (path: string) => void;
  role?: string;
  tasksOn?: boolean;
}) {
  const [base, setBase] = useState<{ sites: Site[]; positions: Position[]; people: Person[] } | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [siteId, setSiteId] = useState("");
  const [on, setOn] = useState(day);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [hideEnd, setHideEnd] = useState(false);
  const [breakMinutes, setBreakMinutes] = useState("");
  const [positionId, setPositionId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [staffIds, setStaffIds] = useState<string[]>([]);
  const [available, setAvailable] = useState(true);
  const [note, setNote] = useState("");
  /** Standard tasks to give each new shift (the tasks add-on). */
  const [taskIds, setTaskIds] = useState<string[]>([]);
  const [repeat, setRepeat] = useState<RepeatChoice>("");
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [until, setUntil] = useState("");
  const [scope, setScope] = useState<Scope>("one");
  const [picks, setPicks] = useState<Pick[]>([]);
  const [pick, setPick] = useState("");
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Record<string, Availability[]>>({});
  const mayChoosePosition = plansRoster(role);

  useEffect(() => {
    Promise.all([
      api<Site[]>("/kitchen/sites"),
      api<Position[]>("/kitchen/positions"),
      api<PeopleList>("/kitchen/people"),
      id === null ? null : api<Shift>(`/kitchen/shifts/${id}`),
    ]).then(
      ([sites, positions, people, found]) => {
        setBase({ sites, positions, people: people.people });
        if (found) {
          setShift(found);
          setSiteId(found.siteId);
          setOn(found.day);
          setStart(found.start);
          setEnd(found.end);
          setHideEnd(found.hideEnd === true);
          setAvailable(found.available !== false);
          setBreakMinutes(found.breakMin ? String(found.breakMin) : "");
          setPositionId(found.positionId ?? "");
          setStaffId(found.staffId ?? "");
          setNote(found.note ?? "");
        } else {
          const remembered = loadSite();
          setSiteId(sites.some((s) => s.id === remembered) ? remembered : (sites[0]?.id ?? ""));
        }
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [id]);

  // The shifts of the saved days at this site, to start a new shift from.
  useEffect(() => {
    setPicks([]);
    setPick("");
    if (id !== null || !siteId) return;
    let stale = false;
    api<{ templates: { id: string; name: string; items?: Item[] }[] }>(
      `/kitchen/roster/templates?siteId=${encodeURIComponent(siteId)}&kind=day&items=1`,
    ).then(
      (r) => {
        if (stale) return;
        const clock = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
        setPicks(
          r.templates.flatMap((tpl) =>
            (tpl.items ?? []).map((i, n) => ({
              key: `${tpl.id}/${n}`,
              label: t("shift.pickLabel", { name: tpl.name, start: clock(i.start_min), end: clock(i.end_min) }),
              start: clock(i.start_min),
              end: clock(i.end_min),
              positionId: i.position_id,
              breakMin: i.break_min,
              hideEnd: i.hide_end === 1,
              available: i.available !== 0,
            })),
          ),
        );
      },
      // A shift can be made without a template.
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [id, siteId]);

  // What the people chosen said about when they can work: shown as a warning, never a block.
  const chosen = id === null ? staffIds : staffId ? [staffId] : [];
  const chosenKey = chosen.join(",");
  useEffect(() => {
    setSaid({});
    let stale = false;
    for (const person of chosenKey ? chosenKey.split(",") : [])
      api<{ availability: Availability[] }>(`/kitchen/availability?staffId=${encodeURIComponent(person)}`).then(
        (r) => {
          if (!stale) setSaid((was) => ({ ...was, [person]: r.availability ?? [] }));
        },
        // The shift can be saved without it.
        () => undefined,
      );
    return () => {
      stale = true;
    };
  }, [chosenKey]);

  function choose(key: string) {
    setPick(key);
    const found = picks.find((p) => p.key === key);
    if (!found) return;
    setStart(found.start);
    setEnd(found.end);
    setPositionId(found.positionId ?? "");
    setBreakMinutes(found.breakMin ? String(found.breakMin) : "");
    setHideEnd(found.hideEnd);
    setAvailable(found.available);
  }

  const back = (to = on) => go(`roster/week/${mondayOf(to)}`);
  async function send(run: () => Promise<unknown>, to?: string) {
    setBusy(true);
    setProblem(null);
    try {
      await run();
      back(to);
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  /** Break and number of times are typed as text: nothing is 0 or none, a number is sent as a number, the rest as typed. */
  const number = (text: string) => (text.trim() === "" ? null : Number.isFinite(Number(text)) ? Number(text) : text);
  const terms = () => ({
    siteId,
    day: on,
    start,
    end,
    breakMinutes: number(breakMinutes) ?? 0,
    positionId: positionId || null,
    staffId: staffId || null,
    note,
    hideEnd,
    available,
  });
  async function create(publish: boolean) {
    setBusy(true);
    setProblem(null);
    setKept(null);
    try {
      const [every, interval] = repeat.split("-");
      const { staffId: _one, ...common } = terms();
      const body = {
        ...common,
        staffIds,
        ...(publish ? { publish: true } : {}),
        ...(repeat === ""
          ? {}
          : {
              repeat: {
                every,
                interval: Number(interval),
                until: until || null,
                ...(every === "week" && weekdays.length > 0 ? { weekdays: weekdays.map(Number) } : {}),
              },
            }),
      };
      const answer = await api<{ shifts: { id: string }[]; published: { blocked: number } | null; why: string | null }>("/kitchen/shifts", {
        method: "POST",
        body,
      });
      if (tasksOn)
        for (const shift of answer.shifts)
          for (const taskId of taskIds) await api("/kitchen/tasks/assignments", { method: "POST", body: { taskId, shiftId: shift.id } });
      // A check that blocks leaves the shifts saved as drafts: stay, and say why.
      if (answer.published && answer.published.blocked > 0) setKept(answer.why ?? t("shift.keptDrafts"));
      else back();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  function save() {
    if (id !== null)
      return send(() => api(`/kitchen/shifts/${id}`, { method: "PUT", body: { ...terms(), ...(shift?.seriesId ? { scope } : {}) } }));
    return create(false);
  }
  const saveCopy = () => send(() => api("/kitchen/shifts", { method: "POST", body: terms() }));
  const takeOff = () =>
    send(
      () => api(`/kitchen/shifts/${id}${shift?.seriesId && scope !== "one" ? `?scope=${scope}` : ""}`, { method: "DELETE" }),
      shift?.day,
    );
  const putBack = () => send(() => api(`/kitchen/shifts/${id}/restore`, { method: "POST" }), shift?.day);

  const at = (field: string) => (problem?.field === field ? problem.message : null);
  const placed = problem?.field != null && FIELDS.includes(problem.field) && !(problem.field.startsWith("repeat.") && repeat === "");
  const title = id === null ? t("shift.newShift") : shift ? `${dayName(shift.day)}, ${shift.start}–${shift.end}` : t("shift.shift");
  const names = repeatNames();
  const removed = shift?.state === "removed";
  const people = base?.people ?? [];
  // Someone who plans only some people sees only those in the lists (the server checks again), and anyone already on this shift.
  const plannable = (list: Person[]) =>
    list.filter((p) => plansForPositions(role, p.positionIds) || p.id === staffId || staffIds.includes(p.id));
  const warnings = chosen.flatMap((person) => {
    const blocking = inTheWayOf(said[person] ?? [], on, start, end);
    return blocking.length === 0
      ? []
      : [
          t("shift.saidCantWork", {
            name: people.find((p) => p.id === person)?.name ?? "",
            when: blocking.map((a) => (a.start && a.end ? `${a.start}–${a.end}` : t("shift.allDay"))).join(", "),
          }),
        ];
  });
  const [every] = repeat.split("-");

  return (
    <>
      <ScreenHeader kicker={t("shift.roster")} title={title} />
      <Body>
        {problem && !placed ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {!base || (id !== null && !shift) ? (
          problem ? (
            <Actions>
              <Button variant="secondary" onClick={() => back(day)}>
                {t("shift.back")}
              </Button>
            </Actions>
          ) : (
            <p>{t("shift.loading")}</p>
          )
        ) : removed ? (
          <>
            <Notice>{t("shift.takenOff")}</Notice>
            <Actions>
              <Button disabled={busy} onClick={() => void putBack()}>
                {t("shift.putBack")}
              </Button>
              <Button variant="secondary" onClick={() => back()}>
                {t("shift.back")}
              </Button>
            </Actions>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {shift?.state === "never" ? <Notice>{t("shift.neverPublished")}</Notice> : null}
            {shift?.state === "changed" && shift.told ? (
              <Notice>
                {t("shift.toldAs", {
                  day: dayName(shift.told.day),
                  start: clock(shift.told.startMin),
                  end: clock(shift.told.endMin),
                  who:
                    shift.told.staffId === null
                      ? t("shift.openShiftShort")
                      : (base.people.find((p) => p.id === shift.told!.staffId)?.name ?? t("shift.someoneWhoLeft")),
                })}
              </Notice>
            ) : null}
            {kept ? (
              <Notice tone="error" toast>
                {kept}
              </Notice>
            ) : null}
            <TextField label={t("shift.day")} type="date" value={on} onChange={setOn} error={at("day")} required />
            {id === null ? (
              <SelectField
                label={t("shift.pick")}
                value={pick}
                onChange={choose}
                options={[{ value: "", label: t("shift.pickNone") }, ...picks.map((p) => ({ value: p.key, label: p.label }))]}
                hint={picks.length === 0 ? t("shift.pickHint") : undefined}
              />
            ) : null}
            <TextField label={t("shift.start")} type="time" value={start} onChange={setStart} error={at("start")} required />
            <TextField label={t("shift.end")} type="time" value={end} onChange={setEnd} error={at("end")} hint={t("shift.endHint")} />
            <Check label={t("shift.openEnded")} hint={t("shift.openEndedHint")} checked={hideEnd} onChange={setHideEnd} />
            <TextField
              label={t("shift.break")}
              value={breakMinutes}
              onChange={setBreakMinutes}
              inputMode="numeric"
              error={at("breakMinutes")}
            />
            {id === null ? (
              <>
                <SelectField<RepeatChoice>
                  label={t("shift.repeat")}
                  value={repeat}
                  onChange={setRepeat}
                  options={REPEATS.map((r) => ({ value: r, label: names[r] }))}
                  error={at("repeat.every") ?? at("repeat.interval")}
                />
                {repeat !== "" ? (
                  <>
                    {every === "week" ? (
                      <ToggleChips
                        label={t("shift.weekdays")}
                        value={weekdays}
                        onChange={setWeekdays}
                        options={[0, 1, 2, 3, 4, 5, 6].map((d) => ({ value: String(d), label: weekdayName(d, true) }))}
                      />
                    ) : null}
                    {at("repeat.weekdays") ? <Notice tone="error">{at("repeat.weekdays")}</Notice> : null}
                    <TextField
                      label={t("shift.until")}
                      type="date"
                      value={until}
                      onChange={setUntil}
                      hint={t("shift.untilHint")}
                      error={at("repeat.until") ?? at("repeat.count")}
                    />
                    <Button type="button" variant="secondary" onClick={() => setUntil(addDays(yearAfter(on), -1))}>
                      {t("shift.oneYear")}
                    </Button>
                  </>
                ) : null}
              </>
            ) : shift?.seriesId ? (
              <>
                <p className="fc-muted">{t("shift.thisRepeats")}</p>
                <SelectField<Scope>
                  label={t("shift.change")}
                  value={scope}
                  onChange={setScope}
                  options={[
                    { value: "one", label: t("shift.thisOne") },
                    { value: "following", label: t("shift.following") },
                    { value: "all", label: t("shift.all") },
                  ]}
                  error={at("scope")}
                />
              </>
            ) : null}
            <hr className="sh-divider" />
            <SelectField
              label={t("shift.site")}
              value={siteId}
              onChange={setSiteId}
              options={base.sites.filter((s) => plansSite(role, s.id) || s.id === siteId).map((s) => ({ value: s.id, label: s.name }))}
              error={at("siteId")}
              required
            />
            <SelectField
              label={t("shift.position")}
              value={positionId}
              onChange={setPositionId}
              disabled={!mayChoosePosition}
              options={[
                { value: "", label: t("shift.noPosition") },
                ...base.positions
                  .filter((p) => plansPosition(role, p.id) || p.id === positionId)
                  .map((p) => ({ value: p.id, label: p.name })),
              ]}
              error={at("positionId")}
            />
            <hr className="sh-divider" />
            <SelectField<"yes" | "no">
              label={t("shift.available")}
              value={available ? "yes" : "no"}
              onChange={(v) => setAvailable(v === "yes")}
              options={[
                { value: "yes", label: t("shift.availableYes") },
                { value: "no", label: t("shift.availableNo") },
              ]}
              hint={t("shift.availableHint")}
              error={at("available")}
            />
            {id === null ? (
              <ToggleChips
                label={t("shift.employees")}
                value={staffIds}
                onChange={setStaffIds}
                options={plannable(base.people).map((p) => ({ value: p.id, label: p.name }))}
              />
            ) : (
              <SelectField
                label={t("shift.person")}
                value={staffId}
                onChange={setStaffId}
                options={[
                  { value: "", label: t("shift.openShift") },
                  ...plannable(base.people).map((p) => ({ value: p.id, label: p.name })),
                ]}
                error={at("staffId")}
              />
            )}
            {id === null && staffIds.length === 0 ? <EmptyState>{t("shift.nobodyChosen")}</EmptyState> : null}
            {id === null && (at("staffId") ?? at("staffIds")) ? <Notice tone="error">{at("staffId") ?? at("staffIds")}</Notice> : null}
            {warnings.map((w) => (
              <Notice key={w}>{w}</Notice>
            ))}
            <hr className="sh-divider" />
            <TextField label={t("shift.note")} value={note} onChange={setNote} error={at("note")} />
            {tasksOn ? (
              <Suspense fallback={null}>
                <ShiftTasks shiftId={id} day={shift?.day ?? on} value={taskIds} onChange={setTaskIds} />
              </Suspense>
            ) : null}
            <Actions>
              <Button type="submit" disabled={busy}>
                {id === null ? t("shift.saveDraft") : t("shift.save")}
              </Button>
              {id === null ? (
                <Button variant="secondary" disabled={busy} onClick={() => void create(true)}>
                  {t("shift.saveAndPublish")}
                </Button>
              ) : null}
              {id !== null ? (
                <>
                  <Button variant="secondary" disabled={busy} onClick={() => void saveCopy()}>
                    {t("shift.saveAsACopy")}
                  </Button>
                  <TwoTap again={t("shift.yesTakeOff")} onConfirm={() => void takeOff()}>
                    {t("shift.takeOff")}
                  </TwoTap>
                </>
              ) : null}
              <Button variant="secondary" onClick={() => back(shift?.day ?? day)}>
                {t("shift.back")}
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}

/** Minutes from midnight as "18:30"; past midnight it wraps. */
const clock = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
