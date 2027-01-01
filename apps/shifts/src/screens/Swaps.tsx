import { useCallback, useEffect, useState } from "react";
import { EmptyState, Button, Line, Notice, SelectField, TextField, copyText, textsOf } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import { dayName, today } from "../days.ts";
import { timesOf, type ToldShift } from "../mine.ts";
import en from "../locales/en/swaps.json";

const t = textsOf("shifts", en);
export interface SwapShift {
  id: string;
  day: string;
  startMin: number;
  endMin: number;
  hideEnd: boolean;
  siteId: string;
  staffId: string | null;
}
export interface SwapView {
  id: string;
  status: "open" | "taken" | "approved" | "refused" | "withdrawn" | "expired";
  fromName: string;
  toName: string | null;
  takerName: string | null;
  shift: SwapShift;
  swapShift: SwapShift | null;
  note: string | null;
  answer: string | null;
}
const times = (s: SwapShift) => (s.hideEnd ? timesOf({ startMin: s.startMin, endMin: s.startMin }).split("–")[0]! : timesOf(s));
const statusText = (v: SwapView) =>
  v.status === "open"
    ? t("swaps.statusOpen")
    : v.status === "taken"
      ? t("swaps.statusTaken", { who: v.takerName ?? "" })
      : v.status === "approved"
        ? t("swaps.statusApproved")
        : v.status === "refused"
          ? t("swaps.statusRefused")
          : v.status === "withdrawn"
            ? t("swaps.statusWithdrawn")
            : t("swaps.statusExpired");

/** On My shifts: offers made to me, my own offers, and the form to offer one of my shifts. */
export function SwapSection({
  shifts,
  colleagues,
  names,
}: {
  shifts: ToldShift[];
  colleagues: ToldShift[];
  names: Record<string, string>;
}) {
  const [data, setData] = useState<{ me: { id: string } | null; mine: SwapView[]; forMe: SwapView[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [shiftId, setShiftId] = useState("");
  const [to, setTo] = useState("anyone");
  const [swapFor, setSwapFor] = useState("");
  const [note, setNote] = useState("");
  const load = useCallback(async () => {
    try {
      setData(await api("/kitchen/my/swaps"));
    } catch {
      setData(null);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  if (!data?.me) return null;
  const now = today();
  const offerable = shifts.filter(
    (s) => s.day >= now && !data.mine.some((m) => (m.status === "open" || m.status === "taken") && m.shift.id === s.id),
  );
  const people = [...new Map(colleagues.filter((c) => c.staffId).map((c) => [c.staffId!, names[c.staffId!] ?? ""])).entries()].filter(
    ([, n]) => n,
  );
  const theirShifts = colleagues.filter((c) => c.day >= now && c.staffId);
  async function act(run: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      setSaid(await run());
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const offer = () =>
    act(async () => {
      await api("/kitchen/my/swaps", {
        method: "POST",
        body: {
          shiftId: shiftId || offerable[0]?.id,
          ...(to === "swap" ? { swapShiftId: swapFor || theirShifts[0]?.id } : to !== "anyone" ? { toStaffId: to } : {}),
          note,
        },
      });
      setNote("");
      return t("swaps.offered");
    });
  const post = (id: string, what: "take" | "decline", done: string) =>
    act(async () => {
      await api(`/kitchen/my/swaps/${id}/${what}`, { method: "POST", body: {} });
      return done;
    });
  const takeBack = (id: string) =>
    act(async () => {
      await api(`/kitchen/my/swaps/${id}`, { method: "DELETE" });
      return t("swaps.takenBack");
    });
  const active = data.mine.filter((m) => m.status === "open" || m.status === "taken");
  return (
    <>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {said ? <Notice toast>{said}</Notice> : null}
      {data.forMe.length > 0 ? (
        <>
          <h2 className="fc-h2">{t("swaps.forMeTitle")}</h2>
          {data.forMe.map((v) => (
            <div key={v.id} className="sh-template">
              <Line
                label={
                  v.swapShift
                    ? t("swaps.forSwapLine", {
                        who: v.fromName,
                        day: dayName(v.shift.day),
                        times: times(v.shift),
                        theirDay: dayName(v.swapShift.day),
                        theirTimes: times(v.swapShift),
                      })
                    : t("swaps.forMeLine", { who: v.fromName, day: dayName(v.shift.day), times: times(v.shift) })
                }
                sub={v.note ?? ""}
                value=""
              />
              <Button disabled={busy} onClick={() => void post(v.id, "take", t("swaps.yesDone"))}>
                {t("swaps.yes")}
              </Button>
              {v.toName ? (
                <Button variant="secondary" disabled={busy} onClick={() => void post(v.id, "decline", t("swaps.noDone"))}>
                  {t("swaps.no")}
                </Button>
              ) : null}
            </div>
          ))}
        </>
      ) : null}
      {data.mine.length > 0 ? (
        <>
          <h2 className="fc-h2">{t("swaps.mineTitle")}</h2>
          {data.mine.map((v) => (
            <div key={v.id} className="sh-template">
              <Line label={t("swaps.mineLine", { day: dayName(v.shift.day), times: times(v.shift) })} sub={statusText(v)} value="" />
              {v.answer ? <p className="fc-muted">{t("swaps.managerWrote", { answer: v.answer })}</p> : null}
              {v.status === "open" || v.status === "taken" ? (
                <Button variant="secondary" disabled={busy} onClick={() => void takeBack(v.id)}>
                  {t("swaps.takeBack")}
                </Button>
              ) : null}
            </div>
          ))}
        </>
      ) : null}
      <h2 className="fc-h2">{t("swaps.offerTitle")}</h2>
      {offerable.length === 0 ? (
        <p className="fc-muted">{t("swaps.noShifts")}</p>
      ) : (
        <>
          <p className="fc-muted">{t("swaps.offerLead")}</p>
          <SelectField
            label={t("swaps.shift")}
            value={shiftId || offerable[0]!.id}
            onChange={setShiftId}
            options={offerable.map((s) => ({ value: s.id, label: `${dayName(s.day)}, ${timesOf(s)}` }))}
          />
          <SelectField
            label={t("swaps.to")}
            value={to}
            onChange={setTo}
            options={[
              { value: "anyone", label: t("swaps.toAnyone") },
              ...people.map(([id, name]) => ({ value: id, label: t("swaps.toPerson", { name }) })),
              ...(theirShifts.length > 0 ? [{ value: "swap", label: t("swaps.toSwap") }] : []),
            ]}
          />
          {to === "swap" ? (
            <SelectField
              label={t("swaps.swapFor")}
              value={swapFor || theirShifts[0]!.id}
              onChange={setSwapFor}
              options={theirShifts.map((c) => ({ value: c.id, label: `${names[c.staffId!] ?? ""}, ${dayName(c.day)}, ${timesOf(c)}` }))}
            />
          ) : null}
          <TextField label={t("swaps.note")} value={note} onChange={setNote} />
          <Button disabled={busy || active.some((a) => a.shift.id === (shiftId || offerable[0]!.id))} onClick={() => void offer()}>
            {t("swaps.offer")}
          </Button>
        </>
      )}
    </>
  );
}

/** On My shifts: the private calendar address. It is shown once, when made. */
export function CalendarSection() {
  const [state, setState] = useState<{ exists: boolean } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      api<{ me: unknown; exists?: boolean }>("/kitchen/my/calendar").then(
        (r) => setState(r.me ? { exists: Boolean(r.exists) } : null),
        () => setState(null),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  if (!state) return null;
  async function make() {
    setError(null);
    setSaid(null);
    try {
      setUrl((await api<{ url: string }>("/kitchen/my/calendar", { method: "POST", body: {} })).url);
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    }
  }
  async function remove() {
    setError(null);
    try {
      await api("/kitchen/my/calendar", { method: "DELETE" });
      setUrl(null);
      setSaid(t("swaps.calendarRemoved"));
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    }
  }
  return (
    <>
      <h2 className="fc-h2">{t("swaps.calendarTitle")}</h2>
      <p className="fc-muted">{state.exists ? t("swaps.calendarHas") : t("swaps.calendarLead")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {said ? <Notice toast>{said}</Notice> : null}
      {url ? (
        <>
          <p className="sh-url">{t("swaps.calendarShown", { url })}</p>
          <Button
            variant="secondary"
            onClick={() => void copyText(url).then((ok) => setSaid(ok ? t("swaps.calendarCopied") : t("swaps.calendarCopyFailed")))}
          >
            {t("swaps.calendarCopy")}
          </Button>
        </>
      ) : null}
      <Button variant="secondary" onClick={() => void make()}>
        {state.exists ? t("swaps.calendarNew") : t("swaps.calendarMake")}
      </Button>
      {state.exists ? (
        <Button variant="secondary" onClick={() => void remove()}>
          {t("swaps.calendarRemove")}
        </Button>
      ) : null}
    </>
  );
}

/** For planners, on the screen of answers: swaps a colleague said yes to. */
export function SwapAnswers() {
  const [data, setData] = useState<{ taken: (SwapView & { fromName: string })[]; open: SwapView[] } | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<NonNullable<typeof data>>("/kitchen/swaps").then(setData, (e) => setError(problemOf(e).message)), []);
  useEffect(() => {
    void load();
  }, [load]);
  async function answer(id: string, approve: boolean) {
    setBusy(true);
    setError(null);
    setSaid(null);
    try {
      await api(`/kitchen/swaps/${id}/answer`, { method: "POST", body: { approve, answer: answers[id] ?? "" } });
      setSaid(approve ? t("swaps.approved") : t("swaps.refused"));
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  if (!data && !error) return null;
  return (
    <>
      <h2 className="fc-h2">{t("swaps.answerTitle")}</h2>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {said ? <Notice toast>{said}</Notice> : null}
      {data && data.taken.length === 0 ? <EmptyState>{t("swaps.answerNothing")}</EmptyState> : null}
      {data && data.open.length > 0 ? <p className="fc-muted">{t("swaps.answerWaiting", { count: data.open.length })}</p> : null}
      {data?.taken.map((v) => (
        <div key={v.id} className="sh-template">
          <Line
            label={
              v.swapShift
                ? t("swaps.answerSwapLine", {
                    from: v.fromName,
                    taker: v.takerName ?? "",
                    day: dayName(v.shift.day),
                    times: times(v.shift),
                    theirDay: dayName(v.swapShift.day),
                    theirTimes: times(v.swapShift),
                  })
                : t("swaps.answerLine", { from: v.fromName, taker: v.takerName ?? "", day: dayName(v.shift.day), times: times(v.shift) })
            }
            sub={v.note ?? ""}
            value=""
          />
          <TextField label={t("swaps.answerNote")} value={answers[v.id] ?? ""} onChange={(x) => setAnswers({ ...answers, [v.id]: x })} />
          <Button disabled={busy} onClick={() => void answer(v.id, true)}>
            {t("swaps.approve")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => void answer(v.id, false)}>
            {t("swaps.refuse")}
          </Button>
        </div>
      ))}
    </>
  );
}
