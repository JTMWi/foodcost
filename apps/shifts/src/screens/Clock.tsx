import { useCallback, useEffect, useState } from "react";
import { Actions, Body, Button, Line, LinkLine, Notice, ScreenHeader, SelectField, TextField, textsOf, type Status } from "@foodcost/ui";
import { api, problemOf, type Position, type Site } from "../api.ts";
import { addDays, dateName, dayName } from "../days.ts";
import { duration, timeOfDay, type BoardRow } from "../clocking.ts";
import { clock } from "../mine.ts";
import en from "../locales/en/clock.json";

const t = textsOf("shifts", en);
const kindName = (kind: string): string =>
  ({
    cancelled: t("clock.kind.cancelled"),
    no_show: t("clock.kind.no_show"),
    sick: t("clock.kind.sick"),
    other: t("clock.kind.other"),
  })[kind] ?? kind;
const eventName = (type: string): string =>
  ({
    "clock.in": t("clock.event.clock.in"),
    "clock.out": t("clock.event.clock.out"),
    "break.start": t("clock.event.break.start"),
    "break.end": t("clock.event.break.end"),
  })[type] ?? type;
const markOf = (r: BoardRow): Status | undefined =>
  r.stillIn || r.status === "missed"
    ? "bad"
    : r.status === "late" || r.status === "absent"
      ? "attention"
      : r.status === "waiting"
        ? undefined
        : "good";
const statusText = (r: BoardRow): string =>
  r.status === "in"
    ? t("clock.status.in", { since: timeOfDay(r.since ?? 0) })
    : r.status === "break"
      ? t("clock.status.break", { since: timeOfDay(r.since ?? 0) })
      : r.status === "done"
        ? t("clock.status.done", { worked: duration(r.workedMin) })
        : r.status === "waiting"
          ? t("clock.status.waiting")
          : r.status === "late"
            ? t("clock.status.late")
            : r.status === "missed"
              ? t("clock.status.missed")
              : t("clock.status.absent", { kind: kindName(r.absence ?? "other") });

function useBoard(day: string, siteId: string) {
  const [rows, setRows] = useState<BoardRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ day, ...(siteId ? { siteId } : {}) });
      setRows((await api<{ rows: BoardRow[] }>(`/kitchen/clock/board?${q}`)).rows);
      setError(null);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [day, siteId]);
  useEffect(() => {
    void load();
  }, [load]);
  return { rows, error, setError, load };
}

/** The day for planners: who is in, on a break, late or has not come. */
export function ClockBoard({ day, go }: { day: string; go: (path: string) => void }) {
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState("");
  const { rows, error } = useBoard(day, siteId);
  useEffect(() => {
    api<Site[]>("/kitchen/sites").then(
      (s) => setSites(s.filter((x) => !x.archived)),
      () => undefined,
    );
  }, []);
  const header = <ScreenHeader kicker={t("clock.boardKicker")} title={`${t("clock.board")}: ${dayName(day)}`} />;
  return (
    <>
      {header}
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <div className="fc-row">
          <Button variant="secondary" onClick={() => go(`clock/${addDays(day, -1)}`)}>
            {t("clock.previous")}
          </Button>
          <Button variant="secondary" onClick={() => go(`clock/${addDays(day, 1)}`)}>
            {t("clock.next")}
          </Button>
        </div>
        {sites.length > 1 ? (
          <SelectField
            label={t("clock.site")}
            value={siteId}
            onChange={setSiteId}
            options={[{ value: "", label: t("clock.allSites") }, ...sites.map((s) => ({ value: s.id, label: s.name }))]}
          />
        ) : null}
        {rows === null && !error ? <p>{t("clock.loading")}</p> : null}
        {rows?.length === 0 ? <p className="fc-muted">{t("clock.nobody")}</p> : null}
        {rows?.map((r) => {
          const mark = markOf(r);
          const sub = [
            r.shift ? t("clock.shiftTimes", { times: `${clock(r.shift.startMin)}–${clock(r.shift.endMin)}` }) : t("clock.noShift"),
            r.stillIn ? t("clock.stillIn") : null,
            r.fromDay ? t("clock.fromDay", { day: dateName(r.fromDay) }) : null,
            r.events.some((e) => e.outside) ? t("clock.outsideNote") : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <LinkLine
              key={r.staffId}
              href={`#clock/${day}/${r.staffId}`}
              label={r.name}
              sub={sub}
              value={statusText(r)}
              {...(mark ? { status: mark } : {})}
              onOpen={() => go(`clock/${day}/${r.staffId}`)}
            />
          );
        })}
        <h2 className="fc-h2">{t("clock.timesheets")}</h2>
        <LinkLine href="#timesheets" label={t("clock.timesheets")} value="" onOpen={() => go("timesheets")} />
        <LinkLine href="#attendance" label={t("clock.attendance")} value="" onOpen={() => go("attendance")} />
      </Body>
    </>
  );
}

interface Candidate {
  staffId: string;
  name: string;
}
interface Absence {
  id: string;
  staffId: string;
  kind: string;
}

/** One person's day: their clock times, with the fixes a manager makes, and marking the shift as away. */
export function ClockPerson({ day, staffId, go }: { day: string; staffId: string; go: (path: string) => void }) {
  const { rows, error: loadError, load } = useBoard(day, "");
  const [positions, setPositions] = useState<Position[]>([]);
  const [absence, setAbsence] = useState<Absence | null>(null);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const [times, setTimes] = useState<Record<string, string>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [add, setAdd] = useState({ as: "clock.out", time: "", next: false, reason: "" });
  const [kind, setKind] = useState("cancelled");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const row = rows?.find((r) => r.staffId === staffId) ?? null;

  const loadAbsence = useCallback(async () => {
    try {
      const r = await api<{ absences: Absence[] }>(`/kitchen/absences?from=${day}&to=${day}&staffId=${staffId}`);
      setAbsence(r.absences[0] ?? null);
    } catch {
      setAbsence(null);
    }
  }, [day, staffId]);
  useEffect(() => {
    void loadAbsence();
    api<Position[]>("/kitchen/positions").then(setPositions, () => undefined);
  }, [loadAbsence]);

  async function act(run: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setField(null);
    setSaid(null);
    try {
      setSaid(await run());
      await Promise.all([load(), loadAbsence()]);
    } catch (e) {
      const p = problemOf(e);
      setError(p.message);
      setField(p.field);
    } finally {
      setBusy(false);
    }
  }
  const correct = (body: Record<string, unknown>) =>
    act(async () => {
      await api("/kitchen/clock/corrections", { method: "POST", body: { staffId, day, ...body } });
      return t("clock.changed");
    });

  const back = () => go(`clock/${day}`);
  const header = <ScreenHeader kicker={t("clock.personKicker", { day: dayName(day) })} title={row?.name ?? ""} />;
  if (!row)
    return (
      <>
        {header}
        <Body>
          {loadError ? (
            <Notice tone="error" toast>
              {loadError}
            </Notice>
          ) : rows ? (
            <p>{t("clock.notFound")}</p>
          ) : (
            <p>{t("clock.loading")}</p>
          )}
          <Actions>
            <Button variant="secondary" onClick={back}>
              {t("clock.back")}
            </Button>
          </Actions>
        </Body>
      </>
    );
  const positionOf = (id: string | null) => positions.find((p) => p.id === id)?.name ?? "";
  const kinds = ["cancelled", "no_show", "sick", "other"] as const;
  return (
    <>
      {header}
      <Body>
        {error && !field ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <Line
          label={statusText(row)}
          sub={
            row.shift
              ? `${t("clock.shiftTimes", { times: `${clock(row.shift.startMin)}–${clock(row.shift.endMin)}` })} ${positionOf(row.shift.positionId)}`.trim()
              : t("clock.noShift")
          }
          value=""
        />
        {row.events.length === 0 ? <p className="fc-muted">{t("clock.noTimes")}</p> : null}
        {row.events.map((e) => {
          const what = eventName(e.type);
          const time = timeOfDay(e.at);
          const key = e.id;
          return (
            <div key={key} className="sh-template">
              <Line
                label={what}
                sub={
                  [
                    e.corrected ? t("clock.moved") : null,
                    e.outside ? t("clock.outsideNote") : null,
                    e.source === "phone"
                      ? t("clock.viaPhone")
                      : e.source === "kiosk"
                        ? t("clock.viaKiosk")
                        : e.source === "till"
                          ? t("clock.viaTill")
                          : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
                value={time}
              />
              <TextField
                label={t("clock.newTime", { what })}
                type="time"
                value={times[key] ?? time}
                onChange={(v) => setTimes((all) => ({ ...all, [key]: v }))}
                error={field === "time" ? error : null}
              />
              <TextField
                label={`${t("clock.reason")} (${what})`}
                hint={t("clock.reasonHint")}
                value={reasons[key] ?? ""}
                onChange={(v) => setReasons((all) => ({ ...all, [key]: v }))}
                error={field === "reason" ? error : null}
              />
              <div className="fc-row">
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void correct({ eventId: key, time: times[key] ?? time, reason: reasons[key] ?? "" })}
                >
                  {t("clock.change", { what, time })}
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void correct({ eventId: key, remove: true, reason: reasons[key] ?? "" })}
                >
                  {t("clock.takeAway", { what, time })}
                </Button>
              </div>
            </div>
          );
        })}

        <h2 className="fc-h2">{t("clock.addTitle")}</h2>
        <SelectField
          label={t("clock.addWhat")}
          value={add.as}
          onChange={(v) => setAdd({ ...add, as: v })}
          options={[
            { value: "clock.in", label: t("clock.event.clock.in") },
            { value: "break.start", label: t("clock.event.break.start") },
            { value: "break.end", label: t("clock.event.break.end") },
            { value: "clock.out", label: t("clock.event.clock.out") },
          ]}
        />
        <TextField
          label={t("clock.addTime")}
          type="time"
          value={add.time}
          onChange={(v) => setAdd({ ...add, time: v })}
          error={field === "time" ? error : null}
        />
        <label className="sh-check">
          <input type="checkbox" checked={add.next} onChange={(e) => setAdd({ ...add, next: e.target.checked })} />
          <span>{t("clock.nextDay")}</span>
        </label>
        <TextField
          label={`${t("clock.reason")} (${t("clock.addTitle")})`}
          hint={t("clock.reasonHint")}
          value={add.reason}
          onChange={(v) => setAdd({ ...add, reason: v })}
          error={field === "reason" ? error : null}
        />
        <Button
          disabled={busy}
          onClick={() =>
            void correct({ as: add.as, time: add.time, ...(add.next ? { onDay: addDays(day, 1) } : {}), reason: add.reason }).then(() =>
              setAdd({ ...add, time: "", reason: "" }),
            )
          }
        >
          {t("clock.add")}
        </Button>

        {row.shift ? (
          <>
            <h2 className="fc-h2">{t("clock.awayTitle")}</h2>
            {absence ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await api(`/kitchen/absences/${absence.id}`, { method: "DELETE" });
                    return t("clock.markTakenOff");
                  })
                }
              >
                {t("clock.takeOffMark", { kind: kindName(absence.kind) })}
              </Button>
            ) : (
              <>
                <SelectField
                  label={t("clock.awayKind")}
                  value={kind}
                  onChange={setKind}
                  options={kinds.map((k) => ({ value: k, label: kindName(k) }))}
                />
                {kind !== "sick" ? (
                  <TextField label={t("clock.awayNote")} value={note} onChange={setNote} error={field === "note" ? error : null} />
                ) : null}
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await api("/kitchen/absences", {
                        method: "POST",
                        body: { shiftId: row.shift!.id, kind, note: kind === "sick" ? "" : note },
                      });
                      return t("clock.marked");
                    })
                  }
                >
                  {t("clock.markAway")}
                </Button>
              </>
            )}
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() =>
                void act(async () => {
                  setCandidates((await api<{ candidates: Candidate[] }>(`/kitchen/absences/candidates/${row.shift!.id}`)).candidates);
                  return "";
                })
              }
            >
              {t("clock.candidates")}
            </Button>
            {candidates?.length === 0 ? <p className="fc-muted">{t("clock.noCandidates")}</p> : null}
            {candidates?.map((c) => (
              <Line key={c.staffId} label={c.name} value="" />
            ))}
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={back}>
            {t("clock.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
