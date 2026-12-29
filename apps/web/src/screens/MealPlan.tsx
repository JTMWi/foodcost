import { useEffect, useState, type FormEvent } from "react";
import { ALLERGEN_NAMES, type Allergen } from "@foodcost/costing";
import {
  Actions,
  Body,
  Button,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  allergenName,
  dateLocale,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { api, ApiError, errorText, plansMeals, setsUpStock } from "../api.ts";
import { addDays, mondayOf, today } from "../mealplan-days.ts";
import { money, parseNumber } from "../format.ts";
import { offerUndo } from "../undo.tsx";
import { MealShopping } from "./MealShopping.tsx";
import { ShoppingLists } from "./ShoppingLists.tsx";
import en from "../locales/en/mealplan.json";

const t = textsOf("web", en);

interface Site {
  id: string;
  name: string;
}
interface Allergens {
  contains: string[];
  mayContain: string[];
  notChecked: boolean;
}
interface Entry {
  id: string;
  day: string;
  slotId: string;
  recipeId: string | null;
  recipeName: string | null;
  note: string | null;
  servings: number;
  allergens: Allergens | null;
  /** Only for someone who may read costs. */
  costCents?: number | null;
}
interface DayFigures {
  day: string;
  dishes: number;
  allergens: Allergens;
  costCents?: number;
  costIncomplete?: boolean;
}
interface Week {
  siteId: string;
  from: string;
  slots: { id: string; name: string }[];
  entries: Entry[];
  days: DayFigures[];
  costCents?: number;
  costIncomplete?: boolean;
}
interface RecipeChoice {
  id: string;
  name: string;
}

const dayName = (day: string, style: "long" | "short" = "long") =>
  new Date(`${day}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: style, day: "numeric", month: "short" });
const allergenList = (keys: string[]) => keys.map((k) => allergenName(k, ALLERGEN_NAMES[k as Allergen] ?? k)).join(", ");

/** The week planner: what is cooked for each meal of each day at one site. It plans only: nothing is ordered or made from here. */
export function MealPlan({ role, currency }: { role: string; currency: string }) {
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "mealplan-sites");
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <RecordGate record={sites}>
      {(loaded) => {
        const list = loaded ?? [];
        const siteId = chosen && list.some((s) => s.id === chosen) ? chosen : (list[0]?.id ?? "");
        if (!siteId)
          return (
            <>
              <ScreenHeader kicker={t("mealplan.intro")} title={t("mealplan.title")} />
              <Body>
                <Notice tone="info">{t("mealplan.noSite")}</Notice>
              </Body>
            </>
          );
        return (
          <PlanWeek
            key={siteId}
            siteId={siteId}
            role={role}
            currency={currency}
            siteChoice={
              list.length > 1 ? (
                <SelectField
                  label={t("mealplan.site")}
                  value={siteId}
                  onChange={setChosen}
                  options={list.map((s) => ({ value: s.id, label: s.name }))}
                />
              ) : null
            }
          />
        );
      }}
    </RecordGate>
  );
}

function PlanWeek({ siteId, role, currency, siteChoice }: { siteId: string; role: string; currency: string; siteChoice: React.ReactNode }) {
  const [from, setFrom] = useState(() => mondayOf(today()));
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [shopping, setShopping] = useState(false);
  const mayPlan = plansMeals(role);
  const week = useRecord<Week>(
    () => api<Week>(`/kitchen/mealplan/week?siteId=${encodeURIComponent(siteId)}&from=${from}`),
    `mealplan-${siteId}-${from}-${reload}`,
  );
  // Undo (from the bar above the bottom menu) brings a change back through the history, then asks the screen to look again.
  useEffect(() => {
    const again = () => setReload((n) => n + 1);
    window.addEventListener("hashchange", again);
    return () => window.removeEventListener("hashchange", again);
  }, []);
  const refresh = () => setReload((n) => n + 1);
  async function act(fn: () => Promise<void>) {
    setError(null);
    try {
      await fn();
      refresh();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function copyLastWeek() {
    await act(async () => {
      const done = await api<{ added: number; batchId: string }>("/kitchen/mealplan/copy-week", {
        method: "POST",
        body: { siteId, from: addDays(from, -7), to: from },
      });
      if (done.added) offerUndo(t("mealplan.copied", { count: done.added }), done.batchId, "mealplan");
      else setError(t("mealplan.copiedNothing"));
    });
  }
  async function makePlans() {
    setError(null);
    setInfo(null);
    try {
      const done = await api<{ made: number }>("/kitchen/mealplan/work", { method: "POST", body: { siteId, from } });
      setInfo(done.made ? t("mealplan.made", { count: done.made }) : t("mealplan.madeNothing"));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      <ScreenHeader
        kicker={t("mealplan.kicker", { from: dayName(from, "short") })}
        title={t("mealplan.title")}
        actionMenu={
          <>
            {mayPlan ? (
              <Button onClick={() => setAdding((on) => !on)} aria-expanded={adding}>
                {t("mealplan.addDish")}
              </Button>
            ) : null}
            {mayPlan ? (
              <Button variant="secondary" onClick={() => void copyLastWeek()}>
                {t("mealplan.copyLastWeek")}
              </Button>
            ) : null}
            {mayPlan && setsUpStock(role) ? (
              <Button variant="secondary" onClick={() => void makePlans()}>
                {t("mealplan.makePlans")}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setShopping((on) => !on)} aria-expanded={shopping}>
              {t("mealplan.shop.button")}
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              {t("mealplan.print")}
            </Button>
          </>
        }
      />
      <Body>
        <p className="fc-line__sub">{t("mealplan.intro")}</p>
        {siteChoice}
        <div className="fc-mealplan__weeks" role="group" aria-label={t("mealplan.title")}>
          <Button variant="secondary" onClick={() => setFrom(addDays(from, -7))}>
            {t("mealplan.previousWeek")}
          </Button>
          <Button variant="secondary" onClick={() => setFrom(mondayOf(today()))}>
            {t("mealplan.thisWeek")}
          </Button>
          <Button variant="secondary" onClick={() => setFrom(addDays(from, 7))}>
            {t("mealplan.nextWeek")}
          </Button>
        </div>
        {info ? <Notice>{info}</Notice> : null}
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <RecordGate record={week}>
          {(w) =>
            w ? (
              <>
                {adding && mayPlan ? (
                  <AddDish
                    week={w}
                    siteId={siteId}
                    onDone={() => {
                      setAdding(false);
                      refresh();
                    }}
                    onCancel={() => setAdding(false)}
                  />
                ) : null}
                {w.costCents != null ? (
                  <p className="fc-line__sub">
                    {t(w.costIncomplete ? "mealplan.weekCostPartial" : "mealplan.weekCost", { amount: money(w.costCents, currency) })}
                  </p>
                ) : null}
                {shopping ? <MealShopping siteId={siteId} from={from} currency={currency} /> : null}
                {shopping ? <ShoppingLists siteId={siteId} from={from} mayMake={mayPlan} /> : null}
                {w.days.map((d) => (
                  <DaySection
                    key={d.day}
                    week={w}
                    figures={d}
                    mayPlan={mayPlan}
                    currency={currency}
                    siteId={siteId}
                    onChanged={refresh}
                    onError={setError}
                  />
                ))}
              </>
            ) : null
          }
        </RecordGate>
      </Body>
    </>
  );
}

function DaySection({
  week,
  figures,
  mayPlan,
  currency,
  siteId,
  onChanged,
  onError,
}: {
  week: Week;
  figures: DayFigures;
  mayPlan: boolean;
  currency: string;
  siteId: string;
  onChanged: () => void;
  onError: (message: string | null) => void;
}) {
  const [copying, setCopying] = useState(false);
  const [target, setTarget] = useState("");
  const here = week.entries.filter((e) => e.day === figures.day);
  const others = [...week.days.map((d) => d.day).filter((d) => d !== figures.day), addDays(figures.day, 7)];
  const label = (d: string) =>
    d === addDays(figures.day, 7) ? t("mealplan.nextWeekSameDay", { day: dayName(d, "short") }) : dayName(d, "short");
  async function copy(e: FormEvent) {
    e.preventDefault();
    onError(null);
    try {
      const done = await api<{ added: number; batchId: string }>("/kitchen/mealplan/copy-day", {
        method: "POST",
        body: { siteId, from: figures.day, to: target || others[0] },
      });
      setCopying(false);
      if (done.added) offerUndo(t("mealplan.copied", { count: done.added }), done.batchId, "mealplan");
      else onError(t("mealplan.copiedNothing"));
      onChanged();
    } catch (err) {
      onError(errorText(err));
    }
  }
  return (
    <section className="fc-mealplan__day" aria-labelledby={`mealplan-${figures.day}`}>
      <h2 id={`mealplan-${figures.day}`}>{dayName(figures.day)}</h2>
      {figures.costCents != null && figures.dishes ? (
        <p className="fc-line__sub">
          {t(figures.costIncomplete ? "mealplan.dayCostPartial" : "mealplan.dayCost", { amount: money(figures.costCents, currency) })}
        </p>
      ) : null}
      {figures.allergens.contains.length ? (
        <p className="fc-line__sub">{t("mealplan.contains", { list: allergenList(figures.allergens.contains) })}</p>
      ) : null}
      {figures.allergens.mayContain.length ? (
        <p className="fc-line__sub">{t("mealplan.mayContain", { list: allergenList(figures.allergens.mayContain) })}</p>
      ) : null}
      {figures.dishes && figures.allergens.notChecked ? <p className="fc-line__sub">{t("mealplan.notChecked")}</p> : null}
      {week.slots.map((slot) => {
        const dishes = here.filter((e) => e.slotId === slot.id);
        return (
          <div key={slot.id} className="fc-mealplan__meal">
            <h3>{slot.name}</h3>
            {dishes.length ? (
              dishes.map((e) => (
                <DishRow key={e.id} entry={e} week={week} mayPlan={mayPlan} currency={currency} onChanged={onChanged} onError={onError} />
              ))
            ) : (
              <p className="fc-line__sub">{t("mealplan.nothingPlanned")}</p>
            )}
          </div>
        );
      })}
      {mayPlan && figures.dishes ? (
        copying ? (
          <form onSubmit={copy} noValidate>
            <SelectField
              label={t("mealplan.copyTo", { day: dayName(figures.day, "short") })}
              value={target || others[0]!}
              onChange={setTarget}
              options={others.map((d) => ({ value: d, label: label(d) }))}
            />
            <Actions>
              <Button type="submit" variant="secondary">
                {t("mealplan.copyDoIt")}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setCopying(false)}>
                {t("mealplan.form.cancel")}
              </Button>
            </Actions>
          </form>
        ) : (
          <Actions>
            <Button variant="secondary" onClick={() => setCopying(true)}>
              {t("mealplan.copyDay")}
            </Button>
          </Actions>
        )
      ) : null}
    </section>
  );
}

const nameOf = (e: Entry) => e.recipeName ?? (e.recipeId === null && e.note ? e.note : t("mealplan.noRecipeName"));

function DishRow({
  entry,
  week,
  mayPlan,
  currency,
  onChanged,
  onError,
}: {
  entry: Entry;
  week: Week;
  mayPlan: boolean;
  currency: string;
  onChanged: () => void;
  onError: (message: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [servings, setServings] = useState(String(entry.servings));
  const [day, setDay] = useState(entry.day);
  const [slotId, setSlotId] = useState(entry.slotId);
  const [fieldError, setFieldError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    setFieldError(null);
    const n = parseNumber(servings);
    if (n === null || n <= 0) return setFieldError(t("mealplan.form.servingsHint"));
    try {
      await api(`/kitchen/mealplan/entries/${entry.id}`, { method: "PUT", body: { servings: n, day, slotId } });
      setEditing(false);
      onChanged();
    } catch (err) {
      setFieldError(errorText(err));
    }
  }
  async function remove() {
    onError(null);
    try {
      const done = await api<{ batchId: string }>(`/kitchen/mealplan/entries/${entry.id}`, { method: "DELETE" });
      offerUndo(t("mealplan.removed", { name: nameOf(entry) }), done.batchId, "mealplan");
      onChanged();
    } catch (err) {
      onError(errorText(err));
    }
  }
  // A dish of a recipe shows its note beside the servings; a note on its own is already the name.
  const sub = [entry.recipeName ? entry.note : null, t("mealplan.servings", { count: entry.servings })].filter(Boolean).join(" · ");
  return (
    <div className="fc-mealplan__dish">
      <Line label={nameOf(entry)} sub={sub} value={entry.costCents != null ? money(entry.costCents, currency) : ""} />
      {mayPlan ? (
        editing ? (
          <form onSubmit={save} noValidate>
            <TextField label={t("mealplan.form.servings")} value={servings} onChange={setServings} inputMode="decimal" error={fieldError} />
            <SelectField
              label={t("mealplan.form.day")}
              value={day}
              onChange={setDay}
              options={week.days.map((d) => ({ value: d.day, label: dayName(d.day, "short") }))}
            />
            <SelectField
              label={t("mealplan.form.meal")}
              value={slotId}
              onChange={setSlotId}
              options={week.slots.map((s) => ({ value: s.id, label: s.name }))}
            />
            <Actions>
              <Button type="submit">{t("mealplan.form.save")}</Button>
              <Button type="button" variant="secondary" onClick={() => setEditing(false)}>
                {t("mealplan.form.cancel")}
              </Button>
            </Actions>
          </form>
        ) : (
          <Actions>
            <Button variant="secondary" onClick={() => setEditing(true)}>
              {t("mealplan.edit")}
            </Button>
            <Button variant="secondary" onClick={() => void remove()}>
              {t("mealplan.remove")}
            </Button>
          </Actions>
        )
      ) : null}
    </div>
  );
}

function AddDish({ week, siteId, onDone, onCancel }: { week: Week; siteId: string; onDone: () => void; onCancel: () => void }) {
  const recipes = useRecord<RecipeChoice[]>(() => api<RecipeChoice[]>("/kitchen/recipes"), "mealplan-recipes");
  const [day, setDay] = useState(week.days.find((d) => d.day >= today())?.day ?? week.from);
  const [slotId, setSlotId] = useState(week.slots[0]?.id ?? "");
  const [recipeId, setRecipeId] = useState("");
  const [note, setNote] = useState("");
  const [servings, setServings] = useState("");
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const typed = servings.trim();
    const n = typed ? parseNumber(typed) : null;
    if (typed && (n === null || n <= 0)) return setError({ field: "servings", message: t("mealplan.form.servingsHint") });
    try {
      await api("/kitchen/mealplan/entries", {
        method: "POST",
        body: { siteId, day, slotId, recipeId: recipeId || null, note: note.trim() || null, servings: n },
      });
      onDone();
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : null, message: errorText(err) });
    }
  }
  const on = (field: string) => (error?.field === field ? error.message : null);
  return (
    <form onSubmit={add} noValidate>
      <SelectField
        label={t("mealplan.form.day")}
        value={day}
        onChange={setDay}
        options={week.days.map((d) => ({ value: d.day, label: dayName(d.day, "short") }))}
      />
      <SelectField
        label={t("mealplan.form.meal")}
        value={slotId}
        onChange={setSlotId}
        options={week.slots.map((s) => ({ value: s.id, label: s.name }))}
      />
      <RecordGate record={recipes}>
        {(list) => (
          <SelectField
            label={t("mealplan.form.recipe")}
            value={recipeId}
            onChange={setRecipeId}
            error={on("recipeId")}
            options={[{ value: "", label: t("mealplan.form.noRecipe") }, ...(list ?? []).map((r) => ({ value: r.id, label: r.name }))]}
          />
        )}
      </RecordGate>
      <TextField label={t("mealplan.form.note")} value={note} onChange={setNote} error={on("note")} />
      <TextField
        label={t("mealplan.form.servings")}
        value={servings}
        onChange={setServings}
        inputMode="decimal"
        hint={t("mealplan.form.servingsHint")}
        error={on("servings")}
      />
      {error && !error.field ? <Notice tone="error">{error.message}</Notice> : null}
      <Actions>
        <Button type="submit" variant="secondary">
          {t("mealplan.form.add")}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel}>
          {t("mealplan.form.cancel")}
        </Button>
      </Actions>
    </form>
  );
}
