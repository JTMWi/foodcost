import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { weakReason } from "./weak.ts";
import { newId, textsOf, dateLocale } from "@foodcost/ui";
import { ask, Refused, Unpaired, type Config } from "../../api.ts";
import {
  doingNow,
  idbBackend,
  offlineSupported,
  type Backend,
  queueRefusal,
  signPunch,
  tryPin,
  Vault,
  withList,
  type Action,
  type Doing,
  type Entry,
  type Person,
  type Saved,
} from "./offline.ts";
import { Pad } from "./Pad.tsx";
import { useClock } from "../poll.ts";
import en from "../../locales/en/clock.json";

// The square code and its small library are fetched only by a kiosk that was set to show it.
const PlaceCode = lazy(() => import("../../PlaceCode.tsx").then((m) => ({ default: m.PlaceCode })));

const t = textsOf("screen", en);
const POLL_MS = 20_000;
const DONE_MS = 6000;

interface Listed {
  people: (Person & { status: Doing })[];
  offline: { people: Person[]; entries: Entry[]; validUntil: number } | null;
  offlineOn: boolean;
}
type Punched =
  | { ok: true; mustChange?: boolean; name?: string; shortPin?: boolean }
  | { ok: false; reason: "wrong" | "locked" | "none"; triesLeft?: number; lockedUntil?: number | null };

type Step =
  | { k: "list" }
  | { k: "action"; p: Person }
  | { k: "pin"; p: Person; action: Action; eventId: string; pin: string; note: string }
  | { k: "change"; p: Person; action: Action | null; eventId: string; oldPin: string; first: string | null; pin: string; note: string }
  | { k: "done"; text: string; p: Person; pin: string | null };

// Words are looked up by whole keys, so a text nobody uses is found (`pnpm texts`).
const actionText = (a: Action) =>
  a === "in"
    ? t("clock.action.in")
    : a === "break_start"
      ? t("clock.action.break_start")
      : a === "break_end"
        ? t("clock.action.break_end")
        : t("clock.action.out");
const doneText = (a: Action, name: string) =>
  a === "in"
    ? t("clock.done.in", { name })
    : a === "break_start"
      ? t("clock.done.break_start", { name })
      : a === "break_end"
        ? t("clock.done.break_end", { name })
        : t("clock.done.out", { name });
const stripText = (why: "full" | "old" | "expired") =>
  why === "full" ? t("clock.strip.full") : why === "old" ? t("clock.strip.old") : t("clock.strip.expired");
const timeOf = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
/** Until when someone is locked out: the time, with the day when that is not today (a lock can last a day). */
const untilOf = (ms: number) =>
  new Date(ms).toDateString() === new Date().toDateString()
    ? timeOf(ms)
    : new Date(ms).toLocaleString(dateLocale(), { weekday: "long", hour: "2-digit", minute: "2-digit" });
const actionsFor = (d: Doing): Action[] => (d === "out" ? ["in"] : d === "in" ? ["break_start", "out"] : ["break_end"]);

/**
 * "Clock": a shared tablet. A person taps their name, chooses what to do and types a PIN. With offline use on (https only) the tablet also
 * keeps a list of check values, saves punches while there is no connection and sends them when it is back. It shows no hours and no
 * pay: only whether a person is in, and the confirmation of what they just did.
 */
export function Clock({ config, backend }: { config: Config; backend?: Backend }) {
  const wantsOffline = (config.config as { offline?: boolean }).offline === true;
  // What the kiosk clocks in with, set in the back office: a square code a phone scans (to start with), the PIN pad alone, or the code with a button to the PIN pad. Without a connection the PIN pad is shown.
  const asked = (config.config as { clockEntry?: string }).clockEntry;
  const entry = asked === "pin" || asked === "both" ? asked : "qr";
  const [view, setView] = useState<"pin" | "qr">(entry === "pin" ? "pin" : "qr");
  // `backend` is for tests, which have no browser database.
  const canOffline = wantsOffline && (backend ? true : offlineSupported());
  const vault = useMemo(() => (canOffline ? new Vault(backend ?? idbBackend()) : null), [canOffline, backend]);
  const saved = useRef<Saved | null>(null);
  const [people, setPeople] = useState<(Person & { status: Doing })[]>([]);
  const [offline, setOffline] = useState(false);
  const [unsent, setUnsent] = useState(0);
  const [problems, setProblems] = useState(0);
  const [step, setStep] = useState<Step>({ k: "list" });
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const busy = useRef(false);
  const now = useClock();

  const persist = useCallback(async () => {
    if (!vault || !saved.current) return;
    await vault.save(saved.current);
    setUnsent(saved.current.queue.length);
    setProblems(saved.current.problems.length);
  }, [vault]);

  // The people shown while there is no connection: the saved list with the queued punches laid over what each was doing.
  const fromSaved = useCallback(() => {
    const s = saved.current;
    if (!s) return [];
    return s.people.map((p) => ({ ...p, status: doingNow(s, p.id) }));
  }, []);

  const send = useCallback(async () => {
    const s = saved.current;
    if (!s || !s.queue.length) return;
    const answer = await ask<{ results: { eventId: string; state: "done" | "refused"; message?: string }[] }>("/clock/sync", {
      method: "POST",
      body: { punches: s.queue.map(({ eventId, staffId, action, at, sig }) => ({ eventId, staffId, action, at, sig })) },
    });
    const by = new Map(answer.results.map((r) => [r.eventId, r]));
    for (const p of s.queue) {
      const r = by.get(p.eventId);
      if (r?.state === "refused")
        s.problems.push({ eventId: p.eventId, name: p.name, action: p.action, at: p.at, message: r.message ?? "" });
    }
    // What the server answered for is off the queue; anything it did not answer for stays until the next contact.
    s.queue = s.queue.filter((p) => !by.has(p.eventId));
    await persist();
  }, [persist]);

  const load = useCallback(async () => {
    try {
      const s = saved.current;
      const query = new URLSearchParams();
      if (canOffline) query.set("offline", "1");
      if (canOffline && s) {
        query.set("pending", String(s.queue.length));
        if (s.queue[0]) query.set("oldest", String(s.queue[0].at));
      }
      const r = await ask<Listed>(`/clock/people${query.size ? `?${query}` : ""}`);
      setPeople(r.people);
      setOffline(false);
      if (canOffline && r.offline) {
        saved.current = withList(
          saved.current,
          {
            people: r.offline.people,
            entries: r.offline.entries,
            validUntil: r.offline.validUntil,
            status: Object.fromEntries(r.people.map((p) => [p.id, p.status])),
          },
          Date.now(),
        );
        await persist();
        if (saved.current.queue.length) await send().catch(() => {});
      }
    } catch (e) {
      if (e instanceof Unpaired) {
        // The screen was removed or its PIN list may no longer be trusted: nothing stays on the tablet.
        await vault?.wipe().catch(() => {});
        window.location.reload();
        return;
      }
      setOffline(true);
      if (canOffline && saved.current) setPeople(fromSaved());
    } finally {
      setLoaded(true);
    }
  }, [canOffline, fromSaved, persist, send, vault]);

  useEffect(() => {
    if (!vault) {
      void load();
      return;
    }
    void (async () => {
      saved.current = await vault.load().catch(() => null);
      if (saved.current) {
        setUnsent(saved.current.queue.length);
        setProblems(saved.current.problems.length);
      }
      // The browser may clear its storage when space is short; this asks it to keep the saved list and the queue.
      void navigator.storage?.persist?.().catch(() => {});
      await load();
    })();
  }, [vault, load]);
  useEffect(() => {
    const id = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    if (step.k !== "done") return;
    // A confirmation that still holds the PIN (to offer a longer one) waits longer, then lets go of it.
    const id = setTimeout(() => setStep({ k: "list" }), step.pin ? DONE_MS * 4 : DONE_MS);
    return () => clearTimeout(id);
  }, [step]);

  const finish = (text: string, p: Person, pin: string | null = null) => {
    setMessage("");
    setStep({ k: "done", text, p, pin });
    void load();
  };
  const refusedText = (r: Extract<Punched, { ok: false }>) =>
    r.reason === "none"
      ? t("clock.noPin")
      : r.reason === "locked"
        ? t("clock.locked", { time: untilOf(r.lockedUntil ?? Date.now()) })
        : t("clock.wrong", { count: r.triesLeft ?? 0 });

  /** Online first; with no connection, and offline use on, the tablet checks the PIN itself and queues the punch. */
  const submit = async (p: Person, action: Action, eventId: string, pin: string) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const r = await ask<Punched>("/clock/punch", { method: "POST", body: { staffId: p.id, pin, action, eventId } });
      if (!r.ok) {
        setMessage(refusedText(r));
        setStep({ k: "pin", p, action, eventId, pin: "", note: "" });
        return;
      }
      if (r.mustChange) {
        setStep({ k: "change", p, action, eventId, oldPin: pin, first: null, pin: "", note: t("clock.mustChange") });
        return;
      }
      setOffline(false);
      finish(doneText(action, r.name ?? p.name), p, r.shortPin ? pin : null);
    } catch (e) {
      if (e instanceof Unpaired) return void load();
      if (e instanceof Refused) {
        setMessage(t("clock.refused", { reason: e.message }));
        setStep({ k: "list" });
        return;
      }
      await queueOffline(p, action, eventId, pin);
    } finally {
      busy.current = false;
    }
  };

  const queueOffline = async (p: Person, action: Action, eventId: string, pin: string) => {
    const s = saved.current;
    setOffline(true);
    if (!canOffline || !s) {
      setMessage(t("clock.noConnection"));
      setStep({ k: "list" });
      return;
    }
    const why = queueRefusal(s, Date.now());
    if (why) {
      setMessage(stripText(why));
      setStep({ k: "list" });
      return;
    }
    const tried = await tryPin(s, p.id, pin, Date.now());
    await persist();
    if (!tried.ok) {
      setMessage(
        tried.reason === "none"
          ? t("clock.queueNoOfflinePin")
          : refusedText({ ok: false, reason: tried.reason, triesLeft: tried.triesLeft, lockedUntil: tried.until }),
      );
      setStep({ k: "pin", p, action, eventId, pin: "", note: "" });
      return;
    }
    const at = Date.now();
    const sig = await signPunch(tried.verifier, { eventId, staffId: p.id, action, at });
    s.queue.push({ eventId, staffId: p.id, name: p.name, action, at, sig });
    await persist();
    setPeople(fromSaved());
    finish(`${doneText(action, p.name)} ${t("clock.done.saved")}`, p);
  };

  const change = async (st: Extract<Step, { k: "change" }>) => {
    if (st.first === null) {
      const weak = weakReason(st.pin);
      if (weak) {
        setStep({
          ...st,
          pin: "",
          note: weak === "same" ? t("clock.weak.same") : weak === "row" ? t("clock.weak.row") : t("clock.weak.common"),
        });
        return;
      }
      setStep({ ...st, first: st.pin, pin: "", note: t("clock.choosePinAgain") });
      return;
    }
    if (st.first !== st.pin) {
      setStep({ ...st, first: null, pin: "", note: t("clock.pinsDiffer") });
      return;
    }
    try {
      const r = await ask<{ ok: boolean; reason?: "wrong" | "locked" | "none"; triesLeft?: number; lockedUntil?: number | null }>(
        "/clock/change-pin",
        {
          method: "POST",
          body: { staffId: st.p.id, pin: st.oldPin, newPin: st.pin },
        },
      );
      if (!r.ok) {
        setMessage(refusedText({ ok: false, reason: r.reason ?? "wrong", triesLeft: r.triesLeft, lockedUntil: r.lockedUntil }));
        setStep({ k: "list" });
        return;
      }
      if (st.action) await submit(st.p, st.action, st.eventId, st.pin);
      else finish(t("clock.pinChanged"), st.p);
    } catch (e) {
      if (e instanceof Refused) setStep({ ...st, first: null, pin: "", note: e.message });
      else {
        setMessage(t("clock.noConnection"));
        setStep({ k: "list" });
      }
    }
  };

  const strip = !offline
    ? wantsOffline && !canOffline
      ? t("clock.strip.noOffline")
      : ""
    : canOffline && saved.current
      ? (() => {
          const why = queueRefusal(saved.current, now.getTime());
          return why ? stripText(why) : t("clock.strip.offline");
        })()
      : "";

  if (entry !== "pin" && view === "qr" && !offline)
    return (
      <main className="sc sc--clock">
        <header className="sc-head">
          <h1>{config.siteName || config.name}</h1>
          <span className="sc-time">{now.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" })}</span>
        </header>
        <Suspense fallback={null}>
          <PlaceCode big />
        </Suspense>
        {entry === "both" ? (
          <button
            type="button"
            className="sc-btn sc-btn--big"
            onClick={() => {
              setMessage("");
              setStep({ k: "list" });
              setView("pin");
            }}
          >
            {t("clock.showPin")}
          </button>
        ) : null}
      </main>
    );

  return (
    <main className="sc sc--clock">
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
        <span className="sc-time">{now.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" })}</span>
      </header>
      {strip ? (
        <p className="sc-strip" role="status">
          {strip}
        </p>
      ) : null}
      {unsent > 0 ? <p className="sc-strip sc-strip--quiet">{t("clock.strip.unsent", { count: unsent })}</p> : null}
      {problems > 0 && saved.current ? (
        <div className="sc-strip sc-strip--warn" role="alert">
          <p>{t("clock.problems", { count: problems })}</p>
          <ul>
            {saved.current.problems.map((x) => (
              <li key={x.eventId}>
                {t("clock.problem", { name: x.name, action: actionText(x.action), time: timeOf(x.at), message: x.message })}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="sc-btn"
            onClick={() => {
              if (saved.current) saved.current.problems = [];
              void persist();
            }}
          >
            {t("clock.problemsClear")}
          </button>
        </div>
      ) : null}
      {message ? (
        <p className="sc-message" role="alert">
          {message}
        </p>
      ) : null}

      {entry === "both" ? (
        <button
          type="button"
          className="sc-btn"
          onClick={() => {
            setMessage("");
            setStep({ k: "list" });
            setView("qr");
          }}
        >
          {t("clock.showQr")}
        </button>
      ) : null}

      {step.k === "list" ? (
        <>
          <h2>{t("clock.choose")}</h2>
          {loaded && people.length === 0 ? <p className="sc-small">{t("clock.nobody")}</p> : null}
          <ul className="sc-names">
            {people.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={`sc-name sc-name--${p.status}`}
                  onClick={() => {
                    setMessage("");
                    setStep({ k: "action", p });
                  }}
                >
                  <span>{p.name}</span>
                  {p.status !== "out" ? (
                    <span className="sc-small">{p.status === "in" ? t("clock.status.in") : t("clock.status.break")}</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {step.k === "action" ? (
        <>
          <h2>{t("clock.hello", { name: step.p.name })}</h2>
          <div className="sc-actions">
            {actionsFor(people.find((x) => x.id === step.p.id)?.status ?? "out").map((a) => (
              <button
                key={a}
                type="button"
                className="sc-btn sc-btn--big"
                onClick={() => setStep({ k: "pin", p: step.p, action: a, eventId: newId(), pin: "", note: "" })}
              >
                {actionText(a)}
              </button>
            ))}
            <button type="button" className="sc-btn" onClick={() => setStep({ k: "list" })}>
              {t("clock.back")}
            </button>
          </div>
        </>
      ) : null}

      {step.k === "pin" ? (
        <>
          <h2>
            {step.p.name} · {actionText(step.action)}
          </h2>
          <p className="sc-small">{step.note || t("clock.pin")}</p>
          <Pad
            value={step.pin}
            onChange={(pin) => setStep({ ...step, pin })}
            onOk={() => void submit(step.p, step.action, step.eventId, step.pin)}
          />
          <button type="button" className="sc-btn" onClick={() => setStep({ k: "list" })}>
            {t("clock.back")}
          </button>
        </>
      ) : null}

      {step.k === "change" ? (
        <>
          <h2>{step.first === null ? t("clock.choosePin") : t("clock.choosePinAgain")}</h2>
          <p className="sc-small">{step.note}</p>
          <Pad value={step.pin} onChange={(pin) => setStep({ ...step, pin })} onOk={() => void change(step)} />
          <button type="button" className="sc-btn" onClick={() => setStep({ k: "list" })}>
            {t("clock.back")}
          </button>
        </>
      ) : null}

      {step.k === "done" ? (
        <>
          <p className="sc-big" role="status">
            {step.text}
          </p>
          {step.pin ? (
            <>
              <p className="sc-small">{t("clock.shortPin")}</p>
              <div className="sc-actions">
                <button
                  type="button"
                  className="sc-btn sc-btn--big"
                  onClick={() =>
                    setStep({
                      k: "change",
                      p: step.p,
                      action: null,
                      eventId: newId(),
                      oldPin: step.pin!,
                      first: null,
                      pin: "",
                      note: t("clock.shortPin"),
                    })
                  }
                >
                  {t("clock.changePin")}
                </button>
                <button type="button" className="sc-btn" onClick={() => setStep({ k: "list" })}>
                  {t("clock.skip")}
                </button>
              </div>
            </>
          ) : null}
        </>
      ) : null}
    </main>
  );
}
