import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Actions, Button, Notice, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import { parseNumber, qty } from "../format.ts";
import en from "../locales/en/plan.json";
import { offerUndo } from "../undo.tsx";

const t = textsOf("web", en);

interface Plan {
  id: string;
  day: string;
  servings: number;
  note: string | null;
  overdue: boolean;
}

const dayText = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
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
export function PlanToMake({ id, servings }: { id: string; servings: number }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () => api<Plan[]>(`/kitchen/stock/production?recipeId=${encodeURIComponent(id)}&open=1`).then(setPlans, () => setPlans([])),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n <= 0) return setError(t("plan.needsNumber"));
    if (!day) return setError(t("plan.needsDay"));
    setBusy(true);
    setError(null);
    try {
      await api("/kitchen/stock/production", { method: "POST", body: { recipeId: id, servings: n, day, note: note || null } });
      setSaid(t("plan.saved", { servings: qty(n), day: dayText(day) }));
      setOpen(false);
      setNote("");
      await load();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 0 ? errorText(err) : err instanceof Error ? err.message : t("plan.failed"));
    } finally {
      setBusy(false);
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
                  <strong>{t(p.overdue ? "plan.lineOverdue" : "plan.line", { servings: qty(p.servings), day: dayText(p.day) })}</strong>
                  {p.note ? <span className="fc-muted">{p.note}</span> : null}
                </div>
                <button
                  type="button"
                  className="fc-photos__btn"
                  onClick={() => void cancel(p)}
                  aria-label={t("plan.cancelThis", { day: dayText(p.day) })}
                >
                  {t("plan.cancelPlan")}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {said ? <Notice>{said}</Notice> : null}
      {open ? (
        <form onSubmit={submit} noValidate>
          <h2 className="fc-h2">{t("plan.title")}</h2>
          <p className="fc-muted">{t("plan.intro")}</p>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <TextField label={t("plan.servings")} value={amount} onChange={setAmount} inputMode="decimal" />
          <TextField label={t("plan.day")} type="date" value={day} onChange={setDay} />
          <TextField label={t("plan.note")} value={note} onChange={setNote} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("plan.saving") : t("plan.save")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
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
