import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf, type PeopleList, type Person, type Position, type Site } from "../api.ts";
import { dayName, mondayOf } from "../days.ts";
import { TwoTap } from "../form.tsx";
import { loadSite, type Shift } from "../roster.ts";
import { inTheWayOf, type Availability } from "../mine.ts";
import en from "../locales/en/shift.json";

const t = textsOf("shifts", en);

/** How a new shift repeats, as one choice: "" not at all, else every-interval. */
const REPEATS = ["", "day-1", "week-1", "week-2", "week-3", "week-4", "month-1"] as const;
type RepeatChoice = (typeof REPEATS)[number];
const repeatNames = (): Record<RepeatChoice, string> => ({
  "": t("shift.doesntRepeat"),
  "day-1": t("shift.everyDay"),
  "week-1": t("shift.everyWeek"),
  "week-2": t("shift.everyWeeks", { count: 2 }),
  "week-3": t("shift.everyWeeks", { count: 3 }),
  "week-4": t("shift.everyWeeks", { count: 4 }),
  "month-1": t("shift.everyMonth"),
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
  "note",
  "repeat.every",
  "repeat.interval",
  "repeat.until",
  "repeat.count",
  "scope",
];

/** One shift: a new one on a day, or a planned one to change, copy, take off or put back. */
export function ShiftForm({ id, day, go }: { id: string | null; day: string; go: (path: string) => void }) {
  const [base, setBase] = useState<{ sites: Site[]; positions: Position[]; people: Person[] } | null>(null);
  const [shift, setShift] = useState<Shift | null>(null);
  const [siteId, setSiteId] = useState("");
  const [on, setOn] = useState(day);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [breakMinutes, setBreakMinutes] = useState("");
  const [positionId, setPositionId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [note, setNote] = useState("");
  const [repeat, setRepeat] = useState<RepeatChoice>("");
  const [until, setUntil] = useState("");
  const [times, setTimes] = useState("");
  const [scope, setScope] = useState<Scope>("one");
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Availability[]>([]);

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
          setBreakMinutes(found.breakMin ? String(found.breakMin) : "");
          setPositionId(found.positionId ?? "");
          setStaffId(found.staffId ?? "");
          setNote(found.note ?? "");
        } else {
          const kept = loadSite();
          setSiteId(sites.some((s) => s.id === kept) ? kept : (sites[0]?.id ?? ""));
        }
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [id]);

  // What the person chosen said about when they can work: shown as a warning, never a block.
  useEffect(() => {
    setSaid([]);
    if (!staffId) return;
    let stale = false;
    api<{ availability: Availability[] }>(`/kitchen/availability?staffId=${encodeURIComponent(staffId)}`).then(
      (r) => {
        if (!stale) setSaid(r.availability ?? []);
      },
      // The shift can be saved without it.
      () => undefined,
    );
    return () => {
      stale = true;
    };
  }, [staffId]);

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
  });
  function save() {
    if (id !== null)
      return send(() => api(`/kitchen/shifts/${id}`, { method: "PUT", body: { ...terms(), ...(shift?.seriesId ? { scope } : {}) } }));
    const [every, interval] = repeat.split("-");
    const body =
      repeat === "" ? terms() : { ...terms(), repeat: { every, interval: Number(interval), until: until || null, count: number(times) } };
    return send(() => api("/kitchen/shifts", { method: "POST", body }));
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
  const blocking = inTheWayOf(said, on, start, end);

  return (
    <>
      <ScreenHeader kicker={t("shift.roster")} title={title} />
      <Body>
        {problem && !placed ? <Notice tone="error">{problem.message}</Notice> : null}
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
            {base.sites.length > 1 ? (
              <SelectField
                label={t("shift.site")}
                value={siteId}
                onChange={setSiteId}
                options={base.sites.map((s) => ({ value: s.id, label: s.name }))}
                error={at("siteId")}
              />
            ) : null}
            <TextField label={t("shift.day")} type="date" value={on} onChange={setOn} error={at("day")} />
            <div className="fc-row">
              <TextField label={t("shift.start")} type="time" value={start} onChange={setStart} error={at("start")} />
              <TextField label={t("shift.end")} type="time" value={end} onChange={setEnd} error={at("end")} hint={t("shift.endHint")} />
            </div>
            <TextField
              label={t("shift.break")}
              value={breakMinutes}
              onChange={setBreakMinutes}
              inputMode="numeric"
              error={at("breakMinutes")}
            />
            <SelectField
              label={t("shift.position")}
              value={positionId}
              onChange={setPositionId}
              options={[{ value: "", label: t("shift.noPosition") }, ...base.positions.map((p) => ({ value: p.id, label: p.name }))]}
              error={at("positionId")}
            />
            <SelectField
              label={t("shift.person")}
              value={staffId}
              onChange={setStaffId}
              options={[{ value: "", label: t("shift.openShift") }, ...base.people.map((p) => ({ value: p.id, label: p.name }))]}
              error={at("staffId")}
            />
            {blocking.length > 0 ? (
              <Notice>
                {t("shift.saidCantWork", {
                  name: base.people.find((p) => p.id === staffId)?.name ?? "",
                  when: blocking.map((a) => (a.start && a.end ? `${a.start}–${a.end}` : t("shift.allDay"))).join(", "),
                })}
              </Notice>
            ) : null}
            <TextField label={t("shift.note")} value={note} onChange={setNote} error={at("note")} />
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
                    <TextField
                      label={t("shift.until")}
                      type="date"
                      value={until}
                      onChange={setUntil}
                      hint={t("shift.untilHint")}
                      error={at("repeat.until")}
                    />
                    <TextField label={t("shift.times")} value={times} onChange={setTimes} inputMode="numeric" error={at("repeat.count")} />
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
            <Actions>
              <Button type="submit" disabled={busy}>
                {t("shift.save")}
              </Button>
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
