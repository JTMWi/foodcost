import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { departmentName, Actions, Button, Notice, SelectField, TextField, textsOf, dateLocale } from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import { parseNumber, qty } from "../format.ts";
import { PutAwayField, readPlaces, type Places } from "../put-away.tsx";
import { UsageNotice, type UsageResult } from "../usage-notice.tsx";
import en from "../locales/en/plan.json";
import { offerUndo } from "../undo.tsx";
import { BatchAsks } from "./BatchAsks.tsx";

const t = textsOf("web", en);

interface Plan {
  id: string;
  siteId?: string;
  staffId?: string | null;
  day: string;
  servings: number;
  note: string | null;
  overdue: boolean;
  status?: "planned" | "done" | "cancelled";
  /** The tasks made for it, one per part of the recipe (a plan can have several). */
  parts?: { from: number; to: number; staffId: string | null; department?: string | null; day: string; start: string | null }[];
  /** Parts of the batch that go on to other sites (a central kitchen). */
  shares?: { id: string; siteId: string; siteName: string; servings: number; sentAt: number | null }[];
}

/** How the recipe falls into tasks for a day and a start, as the server works it out. */
interface Preview {
  steps: string[];
  parts: { from: number; to: number; title: string; restAfter: number; day?: string; start?: string }[];
}
interface PartEdit {
  staffId: string;
  /** The department the part is for, besides or instead of a person. */
  department: string;
  day: string;
  start: string;
}

const dayText = (iso: string) =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
/** Tomorrow on this device's clock, as an ISO date. */
const tomorrow = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * "Plan to make" on a recipe (ADR 0031): servings and a day. An open plan adds what the recipe needs to the suggested orders; it records
 * nothing in stock. The plans still to be made are listed under the button, each can be cancelled.
 */
export function PlanToMake({
  id,
  servings,
  canGive = false,
  canPlan = true,
  canFinish = true,
}: {
  id: string;
  servings: number;
  canGive?: boolean;
  /** May make and cancel plans. */
  canPlan?: boolean;
  /** May finish a plan (whoever counts stock). */
  canFinish?: boolean;
}) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [booked, setBooked] = useState<{ what: string; r: UsageResult; places: { id: string; name: string }[] } | null>(null);
  /** The plan being recorded as prepped while the person chooses where it goes. */
  const [putting, setPutting] = useState<{ plan: Plan; places: Places; place: string } | null>(null);
  const [sites, setSites] = useState<{ id: string; name: string }[]>([]);
  const [people, setPeople] = useState<{ id: string; name: string }[]>([]);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [site, setSite] = useState("");
  /** The plan being changed; null while the form makes a new one. */
  const [editing, setEditing] = useState<Plan | null>(null);
  /** The people, days and times of the plan being changed, shown once instead of the suggestion. */
  const seed = useRef<PartEdit[] | null>(null);
  const [makeTasks, setMakeTasks] = useState(false);
  const [taskStart, setTaskStart] = useState("08:00");
  const [splitAfter, setSplitAfter] = useState<number[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [edits, setEdits] = useState<PartEdit[]>([]);
  const [shares, setShares] = useState<Record<string, string>>({});
  // The places, and (where tasks are on and this person may give them) the people a plan can be given to.
  useEffect(() => {
    void api<{ id: string; name: string }[]>("/kitchen/sites").then(setSites, () => setSites([]));
    if (!canGive) return;
    void api<{ tasks: boolean }>("/kitchen/apps").then(
      (apps) =>
        apps.tasks
          ? api<{ people: { id: string; name: string; displayName?: string }[] }>("/kitchen/people").then(
              (r) => {
                setPeople(r.people.map((p) => ({ id: p.id, name: p.displayName ?? p.name })));
                // The departments are an extra: a part can always go to a person or to nobody.
                void api<{ departments: { id: string; name: string }[] }>("/kitchen/tasks/departments").then(
                  (d) => setDepartments(d.departments),
                  () => setDepartments([]),
                );
              },
              () => setPeople([]),
            )
          : undefined,
      () => undefined,
    );
  }, [canGive]);
  // The tasks the plan would make: asked of the server whenever the day, the start or the places to split change. What was typed for a
  // part's person is kept; its day and time start again from the suggestion.
  useEffect(() => {
    if (!open || !makeTasks || !day || !/^\d{2}:\d{2}$/.test(taskStart)) return;
    let current = true;
    const split = splitAfter.length ? `&split=${splitAfter.join(",")}` : "";
    void api<Preview>(`/kitchen/tasks/recipes/${encodeURIComponent(id)}/plan?day=${day}&start=${taskStart}${split}`).then(
      (p) => {
        if (!current) return;
        setPreview(p);
        const kept = seed.current;
        seed.current = null;
        if (kept && kept.length === p.parts.length) setEdits(kept);
        else
          setEdits((cur) =>
            p.parts.map((x, i) => ({
              staffId: cur[i]?.staffId ?? "",
              department: cur[i]?.department ?? "",
              day: x.day ?? day,
              start: x.start ?? taskStart,
            })),
          );
      },
      () => current && setPreview(null),
    );
    return () => {
      current = false;
    };
  }, [open, makeTasks, day, taskStart, splitAfter, id]);
  const load = useCallback(
    () => api<Plan[]>(`/kitchen/stock/production?recipeId=${encodeURIComponent(id)}&open=1&owing=1`).then(setPlans, () => setPlans([])),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const siteName = (sid?: string) => (sites.length > 1 ? sites.find((x) => x.id === sid)?.name : undefined);
  const lineText = (p: Plan) => {
    const v = {
      servings: qty(p.servings),
      day: dayText(p.day),
      site: siteName(p.siteId) ?? "",
      name: people.find((x) => x.id === p.staffId)?.name ?? "",
    };
    const late = p.overdue;
    if (v.site && v.name) return late ? t("plan.lineAtForOverdue", v) : t("plan.lineAtFor", v);
    if (v.site) return late ? t("plan.lineAtOverdue", v) : t("plan.lineAt", v);
    if (v.name) return late ? t("plan.lineForOverdue", v) : t("plan.lineFor", v);
    return late ? t("plan.lineOverdue", v) : t("plan.line", v);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n <= 0) return setError(t("plan.needsNumber"));
    if (!day) return setError(t("plan.needsDay"));
    if (makeTasks && !preview) return setError(t("plan.needsTasks"));
    // The form can be opened before the list of sites has arrived: the site is then the first one, as the form shows.
    const at = site || sites[0]?.id;
    const sent: { siteId: string; servings: number }[] = [];
    for (const [siteId, text] of Object.entries(shares)) {
      if (!text.trim() || siteId === at) continue;
      const v = parseNumber(text);
      if (v == null || v <= 0) return setError(t("plan.needsShare"));
      sent.push({ siteId, servings: v });
    }
    setBusy(true);
    setError(null);
    try {
      const tasks =
        makeTasks && preview
          ? {
              start: taskStart,
              split: splitAfter,
              parts: edits.map((x) => ({
                staffId: x.staffId,
                day: x.day,
                start: x.start,
                ...(x.department ? { department: x.department } : {}),
              })),
            }
          : null;
      if (editing) {
        // A change sends the whole plan again; the tasks are taken away when the box was unticked.
        const hadTasks = (editing.parts ?? []).length > 0 || Boolean(editing.staffId);
        await api(`/kitchen/stock/production/${editing.id}`, {
          method: "PUT",
          body: {
            servings: n,
            day,
            note: note || null,
            ...(at ? { siteId: at } : {}),
            ...(tasks ? { tasks } : hadTasks ? { tasks: null } : {}),
            ...(sites.length > 1 ? { shares: sent } : {}),
          },
        });
      } else
        await api("/kitchen/stock/production", {
          method: "POST",
          body: {
            recipeId: id,
            servings: n,
            day,
            note: note || null,
            ...(at ? { siteId: at } : {}),
            ...(tasks ? { tasks } : {}),
            ...(sent.length ? { shares: sent } : {}),
          },
        });
      setSaid(editing ? t("plan.changed") : t("plan.saved", { servings: qty(n), day: dayText(day) }));
      setOpen(false);
      setEditing(null);
      setNote("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? errorText(err) : err instanceof Error ? err.message : t("plan.failed"));
    } finally {
      setBusy(false);
    }
  }

  /** Finishing is explicit: record it as prepped (the ingredients come off stock), or only close a plan that was recorded by hand. */
  async function finish(p: Plan, record: boolean, put?: { places: Places; place: string }) {
    setError(null);
    setBooked(null);
    setSaid(null);
    try {
      // A recipe kept in stock ready-made goes to a place, like a delivery: asked first where the site has more than one.
      if (record && !put) {
        const places = await readPlaces(id, p.siteId);
        if (places) return setPutting({ plan: p, places, place: places.first });
      }
      const out = await api<{ usage: UsageResult | null }>(`/kitchen/stock/production/${p.id}/finish`, {
        method: "POST",
        body: put ? { record, locationId: put.place } : { record },
      });
      setPutting(null);
      if (out.usage)
        setBooked({ what: t("plan.recorded", { servings: qty(p.servings) }), r: out.usage, places: put?.places.options ?? [] });
      else setSaid(t("plan.finished"));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("plan.finishFailed"));
    }
  }

  /** Sends the shares for other sites: the batch moves out of this site's stock of the recipe into theirs. */
  async function send(p: Plan) {
    setError(null);
    setBooked(null);
    setSaid(null);
    try {
      const out = await api<{ sent: { siteName: string; result: { out: { qty: number; unit: string } } }[] }>(
        `/kitchen/stock/production/${p.id}/send`,
        { method: "POST", body: {} },
      );
      setSaid(t("plan.sentTo", { join: out.sent.map((x) => `${x.siteName} ${qty(x.result.out.qty)} ${x.result.out.unit}`).join(", ") }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("plan.sendFailed"));
    }
  }

  /** Opens the form on a plan that exists, with what it says now. A plan given to one person the older way shows as one task. */
  function change(p: Plan) {
    const parts = p.parts ?? [];
    setEditing(p);
    setAmount(qty(p.servings));
    setDay(p.day);
    setNote(p.note ?? "");
    setSite(p.siteId ?? sites[0]?.id ?? "");
    setShares(Object.fromEntries((p.shares ?? []).map((x) => [x.siteId, qty(x.servings)])));
    setMakeTasks(parts.length > 0 || Boolean(p.staffId));
    setTaskStart(parts[0]?.start ?? "08:00");
    setSplitAfter(parts.slice(0, -1).map((x) => x.to + 1));
    seed.current = parts.length
      ? parts.map((x) => ({ staffId: x.staffId ?? "", department: x.department ?? "", day: x.day, start: x.start ?? "" }))
      : p.staffId
        ? [{ staffId: p.staffId, department: "", day: p.day, start: "" }]
        : null;
    setPreview(null);
    setEdits([]);
    setError(null);
    setSaid(null);
    setOpen(true);
  }

  /** A send made by mistake: the amount comes back from the other site and the share waits again. */
  async function takeBack(p: Plan, shareId: string) {
    setError(null);
    setBooked(null);
    setSaid(null);
    try {
      const out = await api<{ siteName: string; result: { in: { qty: number; unit: string } } }>(
        `/kitchen/stock/production/${p.id}/take-back`,
        { method: "POST", body: { shareId } },
      );
      setSaid(t("plan.tookBack", { site: out.siteName, qty: qty(out.result.in.qty), unit: out.result.in.unit }));
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("plan.takeBackFailed"));
    }
  }

  async function cancel(p: Plan) {
    setError(null);
    try {
      const out = await api<{ batchId: string }>(`/kitchen/stock/production/${p.id}/cancel`, { method: "POST", body: {} });
      offerUndo(t("plan.cancelled"), out.batchId);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("plan.cancelFailed"));
    }
  }

  return (
    <>
      {plans?.length ? (
        <>
          <h2 className="fc-h2">{t("plan.planned")}</h2>
          <ul className="fc-barcodes__list">
            {plans.map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{lineText(p)}</strong>
                  {p.note ? <span className="fc-muted">{p.note}</span> : null}
                  {(p.parts ?? []).length > 1 || (p.parts ?? []).some((x) => x.start)
                    ? (p.parts ?? []).map((x, i) => (
                        <span key={i} className="fc-muted">
                          {t("plan.partLine", {
                            n: i + 1,
                            count: (p.parts ?? []).length,
                            name: people.find((q) => q.id === x.staffId)?.name ?? t("plan.nobody"),
                            day: dayText(x.day),
                            start: x.start ?? "",
                          })}
                        </span>
                      ))
                    : null}
                  {p.status === "done" ? (
                    <span className="fc-muted">{(p.shares ?? []).some((x) => !x.sentAt) ? t("plan.madeAlready") : t("plan.madeSent")}</span>
                  ) : null}
                  {(p.shares ?? []).map((x) => (
                    <span key={x.id} className="fc-muted">
                      {t(x.sentAt ? "plan.shareSent" : "plan.shareWaiting", { site: x.siteName, servings: qty(x.servings) })}
                    </span>
                  ))}
                </div>
                {canFinish && (p.shares ?? []).some((x) => !x.sentAt) ? (
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => void send(p)}
                    aria-label={t("plan.sendLabel", { day: dayText(p.day) })}
                  >
                    {t("plan.send")}
                  </button>
                ) : null}
                {canFinish && p.status !== "done" ? (
                  <>
                    <button
                      type="button"
                      className="fc-photos__btn"
                      onClick={() => void finish(p, true)}
                      aria-label={t("plan.recordLabel", { day: dayText(p.day) })}
                    >
                      {t("plan.record")}
                    </button>
                    <button
                      type="button"
                      className="fc-photos__btn"
                      onClick={() => void finish(p, false)}
                      aria-label={t("plan.justFinishLabel", { day: dayText(p.day) })}
                    >
                      {t("plan.justFinish")}
                    </button>
                  </>
                ) : null}
                {canFinish
                  ? (p.shares ?? [])
                      .filter((x) => x.sentAt)
                      .map((x) => (
                        <button
                          key={x.id}
                          type="button"
                          className="fc-photos__btn"
                          onClick={() => void takeBack(p, x.id)}
                          aria-label={t("plan.takeBackLabel", { site: x.siteName, day: dayText(p.day) })}
                        >
                          {t("plan.takeBack", { site: x.siteName })}
                        </button>
                      ))
                  : null}
                {canPlan && p.status !== "done" ? (
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => change(p)}
                    aria-label={t("plan.changeThis", { day: dayText(p.day) })}
                  >
                    {t("plan.change")}
                  </button>
                ) : null}
                {canPlan && p.status !== "done" ? (
                  <button
                    type="button"
                    className="fc-photos__btn"
                    onClick={() => void cancel(p)}
                    aria-label={t("plan.cancelThis", { day: dayText(p.day) })}
                  >
                    {t("plan.cancelPlan")}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {canFinish && plans?.length ? <p className="fc-muted">{t("plan.finishHint")}</p> : null}
      <BatchAsks recipeId={id} servings={servings} sites={sites} canAsk={canFinish} canAnswer={canPlan} onChanged={() => void load()} />
      {error && !open ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {said ? <Notice toast>{said}</Notice> : null}
      {booked ? <UsageNotice what={booked.what} r={booked.r} where={(l) => booked.places.find((x) => x.id === l)?.name ?? ""} /> : null}
      {putting ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void finish(putting.plan, true, putting);
          }}
          noValidate
        >
          <h2 className="fc-h2">{t("plan.putTitle", { day: dayText(putting.plan.day) })}</h2>
          <PutAwayField places={putting.places} value={putting.place} onChange={(place) => setPutting({ ...putting, place })} />
          <Actions>
            <Button type="submit">{t("plan.record")}</Button>
            <Button variant="secondary" onClick={() => setPutting(null)}>
              {t("plan.cancelForm")}
            </Button>
          </Actions>
        </form>
      ) : null}
      {!canPlan ? null : open ? (
        <form onSubmit={submit} noValidate>
          <h2 className="fc-h2">{editing ? t("plan.changeTitle") : t("plan.title")}</h2>
          <p className="fc-muted">{t("plan.intro")}</p>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          <TextField label={t("plan.servings")} value={amount} onChange={setAmount} inputMode="decimal" required />
          <TextField label={t("plan.day")} type="date" value={day} onChange={setDay} required />
          {sites.length > 1 ? (
            <SelectField
              label={t("plan.site")}
              value={site}
              onChange={setSite}
              options={sites.map((x) => ({ value: x.id, label: x.name }))}
            />
          ) : null}
          {sites.length > 1
            ? sites
                .filter((x) => x.id !== (site || sites[0]?.id))
                .map((x) => (
                  <TextField
                    key={x.id}
                    label={t("plan.shareFor", { site: x.name })}
                    value={shares[x.id] ?? ""}
                    onChange={(v) => setShares((cur) => ({ ...cur, [x.id]: v }))}
                    inputMode="decimal"
                    hint={t("plan.shareHint")}
                  />
                ))
            : null}
          {people.length ? (
            <>
              <label className="fc-check">
                <input type="checkbox" checked={makeTasks} onChange={(e) => setMakeTasks(e.target.checked)} /> {t("plan.makeTasks")}
              </label>
              {makeTasks ? (
                <fieldset>
                  <legend>{t("plan.tasksTitle")}</legend>
                  <p className="fc-muted">{t("plan.tasksHint")}</p>
                  <TextField label={t("plan.startsAt")} type="time" value={taskStart} onChange={setTaskStart} />
                  {preview && preview.steps.length > 1 ? (
                    <ol>
                      {preview.steps.map((text, i) => {
                        const n = i + 1;
                        const resting = preview.parts.some((x) => x.to === i && x.restAfter > 0);
                        if (i === preview.steps.length - 1) return <li key={i}>{text}</li>;
                        return (
                          <li key={i}>
                            {text}{" "}
                            <label className="fc-check">
                              <input
                                type="checkbox"
                                checked={resting || splitAfter.includes(n)}
                                disabled={resting}
                                onChange={(e) =>
                                  setSplitAfter((cur) =>
                                    e.target.checked ? [...cur, n].sort((x, y) => x - y) : cur.filter((x) => x !== n),
                                  )
                                }
                              />{" "}
                              {t(resting ? "plan.splitRest" : "plan.splitAfter", { n })}
                            </label>
                          </li>
                        );
                      })}
                    </ol>
                  ) : null}
                  {preview
                    ? preview.parts.map((part, i) => (
                        <div key={`${part.from}-${part.to}`}>
                          <p>
                            <strong>{part.title}</strong>
                          </p>
                          <SelectField
                            label={t("plan.partPerson", { n: i + 1 })}
                            value={edits[i]?.staffId ?? ""}
                            onChange={(v) => setEdits((cur) => cur.map((x, j) => (j === i ? { ...x, staffId: v } : x)))}
                            options={[{ value: "", label: t("plan.nobody") }, ...people.map((x) => ({ value: x.id, label: x.name }))]}
                          />
                          {departments.length ? (
                            <SelectField
                              label={t("plan.partDepartment", { n: i + 1 })}
                              value={edits[i]?.department ?? ""}
                              onChange={(v) => setEdits((cur) => cur.map((x, j) => (j === i ? { ...x, department: v } : x)))}
                              options={[
                                { value: "", label: t("plan.noDepartment") },
                                ...departments.map((x) => ({ value: x.id, label: departmentName(x) })),
                              ]}
                            />
                          ) : null}
                          <TextField
                            label={t("plan.partDay", { n: i + 1 })}
                            type="date"
                            value={edits[i]?.day ?? ""}
                            onChange={(v) => setEdits((cur) => cur.map((x, j) => (j === i ? { ...x, day: v } : x)))}
                          />
                          <TextField
                            label={t("plan.partStart", { n: i + 1 })}
                            type="time"
                            value={edits[i]?.start ?? ""}
                            onChange={(v) => setEdits((cur) => cur.map((x, j) => (j === i ? { ...x, start: v } : x)))}
                          />
                        </div>
                      ))
                    : null}
                </fieldset>
              ) : null}
            </>
          ) : null}
          <TextField label={t("plan.note")} value={note} onChange={setNote} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("plan.saving") : t("plan.save")}
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setOpen(false);
                setEditing(null);
              }}
            >
              {t("plan.cancelForm")}
            </Button>
          </Actions>
        </form>
      ) : (
        <Actions>
          <Button
            variant="secondary"
            onClick={() => {
              setAmount(qty(servings));
              setDay(tomorrow());
              setSite((cur) => cur || sites[0]?.id || "");
              setEditing(null);
              seed.current = null;
              setNote("");
              setMakeTasks(false);
              setSplitAfter([]);
              setPreview(null);
              setEdits([]);
              setShares({});
              setError(null);
              setSaid(null);
              setOpen(true);
            }}
          >
            {t("plan.open")}
          </Button>
        </Actions>
      )}
    </>
  );
}
