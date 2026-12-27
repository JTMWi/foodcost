import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, productName, ScreenHeader, SelectField, TextField, dateLocale, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import type { Company } from "../App.tsx";
import { parseNumber, qty, todayIso } from "../format.ts";
import { SitePicker } from "../SitePicker.tsx";
import { useSite } from "../site.ts";
import en from "../locales/en/plans.json";

const t = textsOf("inventory", en);

interface Plan {
  id: string;
  recipeId: string;
  recipeName: string;
  day: string;
  servings: number;
  note: string | null;
  overdue: boolean;
}
/** A kept-ready recipe that is below par, and the batch that would bring it back. */
interface ParSuggestion {
  recipeId: string;
  recipeName: string;
  servings: number;
  unit: string;
  have: number;
  par: number;
}
interface RecipeOption {
  id: string;
  name: string;
}

const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0 ? t("plans.plansNeedSignal") : e instanceof Error ? e.message : t("plans.somethingWentWrong");
const dayText = (iso: string) =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/**
 * The batches planned for a site (ADR 0031), seen from the stock room: plan one, change its servings or day, finish it (booked as made,
 * or only closed) or drop it. Giving a plan to a person, sharing it with other sites and sending it on stay in the phone app.
 */
export function Plans({ company, go }: { company: Company; go: (path: string) => void }) {
  const site = useSite(company);
  const siteId = site.siteId;
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [belowPar, setBelowPar] = useState<ParSuggestion[]>([]);
  const [recipes, setRecipes] = useState<RecipeOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The form: a new plan (`id` null) or the change of one. */
  const [form, setForm] = useState<{ id: string | null; recipeId: string; servings: string; day: string; note: string } | null>(null);
  /** The plan whose drop is waiting for the second tap. */
  const [dropping, setDropping] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<Plan[]>(`/kitchen/stock/production?open=1${siteId ? `&site=${siteId}` : ""}`).then(setPlans, (e) => {
        setPlans([]);
        setError(errorText(e));
      }),
    [siteId],
  );
  /** What is below par; a person who may not plan gets no answer and no card. */
  const loadPar = useCallback(
    () =>
      api<{ suggestions: ParSuggestion[] }>(`/kitchen/stock/production/par${siteId ? `?site=${siteId}` : ""}`).then(
        (r) => setBelowPar(r.suggestions),
        () => setBelowPar([]),
      ),
    [siteId],
  );
  useEffect(() => {
    setPlans(null);
    void load();
    void loadPar();
  }, [load, loadPar]);

  async function makeUpToPar() {
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      const r = await api<{ made: ParSuggestion[] }>(`/kitchen/stock/production/par${siteId ? `?site=${siteId}` : ""}`, {
        method: "POST",
        body: {},
      });
      setSaid(t("plans.madeUpToPar", { count: r.made.length }));
      await Promise.all([load(), loadPar()]);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  function openNew() {
    setForm({ id: null, recipeId: "", servings: "", day: todayIso(), note: "" });
    if (!recipes.length)
      api<RecipeOption[]>("/kitchen/recipes").then(
        (list) => setRecipes(list.map((r) => ({ id: r.id, name: r.name }))),
        (e) => setError(errorText(e)),
      );
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setError(null);
    setSaid(null);
    const n = parseNumber(form.servings);
    if (!form.id && !form.recipeId) return setError(t("plans.needsRecipe"));
    if (n == null || n <= 0) return setError(t("plans.needsNumber"));
    if (!form.day) return setError(t("plans.needsDay"));
    setBusy(true);
    try {
      if (form.id) {
        await api(`/kitchen/stock/production/${form.id}`, {
          method: "PUT",
          body: { servings: n, day: form.day, note: form.note || null },
        });
        setSaid(t("plans.changed"));
      } else {
        // Without a chosen site the server plans for the business's first site, as everywhere else in this app.
        await api("/kitchen/stock/production", {
          method: "POST",
          body: { recipeId: form.recipeId, servings: n, day: form.day, note: form.note || null, ...(siteId ? { siteId } : {}) },
        });
        setSaid(
          t("plans.saved", {
            servings: qty(n),
            recipe: recipes.find((r) => r.id === form.recipeId)?.name ?? "",
            day: dayText(form.day),
          }),
        );
      }
      setForm(null);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function finish(p: Plan, record: boolean) {
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      await api(`/kitchen/stock/production/${p.id}/finish`, { method: "POST", body: { record } });
      setSaid(record ? t("plans.booked", { servings: qty(p.servings), recipe: p.recipeName }) : t("plans.closed"));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function drop(p: Plan) {
    if (dropping !== p.id) return setDropping(p.id);
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      await api(`/kitchen/stock/production/${p.id}/cancel`, { method: "POST", body: {} });
      setDropping(null);
      setSaid(t("plans.dropped"));
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("plans.inventory")} title={t("plans.plans")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <SitePicker choice={site} />
        {form ? (
          <form onSubmit={(e) => void save(e)} noValidate>
            {form.id ? null : (
              <SelectField
                label={t("plans.recipe")}
                value={form.recipeId}
                onChange={(v) => setForm({ ...form, recipeId: v })}
                options={[{ value: "", label: t("plans.chooseARecipe") }, ...recipes.map((r) => ({ value: r.id, label: r.name }))]}
                required
              />
            )}
            <TextField label={t("plans.servings")} value={form.servings} onChange={(v) => setForm({ ...form, servings: v })} required />
            <TextField label={t("plans.day")} type="date" value={form.day} onChange={(v) => setForm({ ...form, day: v })} required />
            <TextField label={t("plans.noteOptional")} value={form.note} onChange={(v) => setForm({ ...form, note: v })} />
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy ? t("plans.saving") : form.id ? t("plans.saveChange") : t("plans.savePlan")}
              </Button>
              <Button variant="secondary" onClick={() => setForm(null)}>
                {t("plans.cancel")}
              </Button>
            </Actions>
          </form>
        ) : (
          <Actions>
            <Button onClick={openNew}>{t("plans.makeAPlan")}</Button>
          </Actions>
        )}
        {belowPar.length ? (
          <div className="inv-card">
            <p>
              <strong>{t("plans.belowPar")}</strong>
            </p>
            {belowPar.map((b) => (
              <Line
                key={b.recipeId}
                label={b.recipeName}
                sub={t("plans.haveOfPar", { have: qty(b.have), par: qty(b.par), unit: b.unit })}
                value={t("plans.makeServings", { count: b.servings, servings: qty(b.servings) })}
              />
            ))}
            <Actions>
              <Button variant="secondary" disabled={busy} onClick={() => void makeUpToPar()}>
                {t("plans.makeUpToPar")}
              </Button>
            </Actions>
          </div>
        ) : null}
        {!plans ? (
          <p>{t("plans.loading")}</p>
        ) : plans.length === 0 ? (
          <p className="fc-muted">{t("plans.nothingPlanned")}</p>
        ) : (
          plans.map((p) => (
            <div key={p.id} className="inv-card">
              <Line
                label={<strong>{p.recipeName}</strong>}
                sub={p.note ?? undefined}
                value={t(p.overdue ? "plans.lineOverdue" : "plans.line", { servings: qty(p.servings), day: dayText(p.day) })}
              />
              <Actions>
                <Button variant="secondary" disabled={busy} onClick={() => void finish(p, true)}>
                  {t("plans.preppedItBooked")}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void finish(p, false)}>
                  {t("plans.alreadyRecorded")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setForm({ id: p.id, recipeId: p.recipeId, servings: String(p.servings), day: p.day, note: p.note ?? "" })}
                >
                  {t("plans.change")}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => void drop(p)}>
                  {dropping === p.id ? t("plans.reallyDrop") : t("plans.dropIt")}
                </Button>
              </Actions>
            </div>
          ))
        )}
        <p className="fc-muted">{t("plans.tasksStayInTheFoodcostApp", { product: productName() })}</p>
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("plans.cancel")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
