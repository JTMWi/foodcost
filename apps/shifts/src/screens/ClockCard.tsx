import { useCallback, useEffect, useState } from "react";
import { Button, Line, Notice, SelectField, TextField, couldNotTellIfSaved, textsOf, useAttemptId } from "@foodcost/ui";
import { api, ApiError, problemOf } from "../api.ts";
import { duration, timeOfDay, type MyClock } from "../clocking.ts";
import { forgetPlace, keptCode, keptTag, readPosition } from "../here.ts";
import en from "../locales/en/clock.json";

const t = textsOf("shifts", en);
type Action = "in" | "break_start" | "break_end" | "out";

/**
 * The person's own clock (ADR 0024): clock in, a break, clock out. The moment is the server's, so a wrong phone
 * clock changes nothing. A try again after no answer carries the same id, so it is recorded once.
 */
export function ClockCard() {
  const [data, setData] = useState<MyClock | null>(null);
  const [site, setSite] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(() => keptCode());
  const [locating, setLocating] = useState(false);
  const attempt = useAttemptId();

  const load = useCallback(async () => {
    try {
      const d = await api<MyClock>("/kitchen/my/clock");
      setData(d);
      setSite((kept) => kept || (d.sites?.[0]?.id ?? ""));
    } catch {
      // The roster above says what is wrong with the connection; no card is better than a wrong one.
      setData(null);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data?.me || !data.status || !data.canClock) return null;
  const { status, sites = [], openTasks = 0 } = data;

  async function send(action: Action, tasksDone?: boolean) {
    setBusy(true);
    setError(null);
    const sent = { action, ...(action === "in" && site ? { siteId: site } : {}), ...(tasksDone === undefined ? {} : { tasksDone }) };
    // What shows the person is at the site is gathered at the tap and sent with it; nothing is kept. A position is read only where
    // the site asks for one.
    const here = sites.find((s) => s.id === (site || sites[0]?.id))?.place;
    let place: Record<string, unknown> | undefined;
    if (action === "in" && here?.own === "place") {
      const tag = keptTag(site || sites[0]?.id || "");
      place = { ...(code.trim() ? { code: code.trim() } : {}), ...(tag ? { tag, tagSite: site || sites[0]?.id } : {}) };
      if (here.circle) {
        setLocating(true);
        const at = await readPosition();
        setLocating(false);
        if (at) place = { ...place, ...at };
      }
    }
    try {
      await api("/kitchen/my/clock", { method: "POST", body: { ...sent, ...(place ? { place } : {}), eventId: attempt.idFor(sent) } });
      attempt.settled();
      if (action === "in") {
        forgetPlace();
        setCode("");
      }
      setAsking(false);
      await load();
    } catch (e) {
      // No answer: it may have been saved, and trying again is safe. Any answer ends this attempt's id.
      if (e instanceof ApiError && e.status === 0) setError(couldNotTellIfSaved());
      else {
        attempt.settled();
        setError(problemOf(e).message);
      }
    } finally {
      setBusy(false);
    }
  }
  const clockOut = () => (openTasks > 0 ? setAsking(true) : void send("out"));

  return (
    <section aria-label={t("clock.title")} className="sh-news">
      <h2 className="fc-h2">{t("clock.title")}</h2>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <Line
        label={
          status.status === "out"
            ? t("clock.out")
            : status.status === "break"
              ? t("clock.break", { since: timeOfDay(status.since ?? 0) })
              : t("clock.in", { since: timeOfDay(status.since ?? 0), worked: duration(status.todayMin) })
        }
        value=""
        status={status.status === "out" ? undefined : "good"}
      />
      {status.forgotten ? <Notice>{t("clock.forgotten")}</Notice> : null}
      {asking ? (
        <>
          <p>{t("clock.tasksOpen", { count: openTasks })}</p>
          <div className="fc-row">
            <Button disabled={busy} onClick={() => void send("out", true)}>
              {t("clock.tasksYes")}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void send("out", false)}>
              {t("clock.tasksNo")}
            </Button>
          </div>
        </>
      ) : status.status === "out" ? (
        <>
          {sites.length > 1 ? (
            <SelectField
              label={t("clock.where")}
              value={site}
              onChange={setSite}
              options={sites.map((s) => ({ value: s.id, label: s.name }))}
            />
          ) : null}
          {(sites.find((s) => s.id === (site || sites[0]?.id))?.place?.code ?? false) ? (
            <TextField
              label={t("clock.code")}
              hint={t("clock.codeHint")}
              value={code}
              onChange={setCode}
              inputMode="numeric"
              autoComplete="one-time-code"
            />
          ) : null}
          {keptTag(site || sites[0]?.id || "") ? <Notice>{t("clock.tagRead")}</Notice> : null}
          {locating ? <p role="status">{t("clock.locating")}</p> : null}
          <Button disabled={busy} onClick={() => void send("in")}>
            {t("clock.clockIn")}
          </Button>
        </>
      ) : status.status === "break" ? (
        <Button disabled={busy} onClick={() => void send("break_end")}>
          {t("clock.endBreak")}
        </Button>
      ) : (
        <div className="fc-row">
          <Button variant="secondary" disabled={busy} onClick={() => void send("break_start")}>
            {t("clock.startBreak")}
          </Button>
          <Button disabled={busy} onClick={clockOut}>
            {t("clock.clockOut")}
          </Button>
        </div>
      )}
    </section>
  );
}
