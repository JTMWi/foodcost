import { useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  Figure,
  Line,
  LinkLine,
  Missing,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
} from "@foodcost/ui";
import { newStep, PhotoEditor, PhotoGallery, StepPhoto, StepsEditor, type StepDraft } from "./Photos.tsx";
import { api, ApiError, costReportHref, editsPrices, editsRecipes, seesCosts } from "../api.ts";
import { isUnit, UNITS as UNIT_SIZES } from "@foodcost/costing";
import { money, parseNumber, qty, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import { Labels, type LabelView } from "./Labels.tsx";
import { CostTrend } from "./PriceHistory.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";

interface RecipeSummary {
  id: string;
  name: string;
  servings: number;
  yield: { qty: number; unit: string } | null;
  perServingCents?: number | null;
  incompleteLines?: number;
}
interface RecipeLineView {
  id: string;
  ingredientId: string | null;
  groupId: string | null;
  subRecipeId: string | null;
  name: string;
  qty: number;
  unit: string;
  yieldPercent: number | null;
  note: string | null;
  costCents?: number | null;
  problem?: string;
}
interface RecipeView {
  id: string;
  name: string;
  servings: number;
  yield: { qty: number; unit: string } | null;
  steps: { text: string; imageId?: string }[];
  photos?: string[];
  lines: RecipeLineView[];
  totals?: { totalCents: number; incompleteLines: number; perServingCents: number | null };
  labels: LabelView;
}

const PROBLEM: Record<string, string> = {
  no_price: "No price yet",
  units_differ: "Units don't match the price",
  unknown_unit: "Unknown unit",
  recipe_missing: "Recipe missing",
  recipe_uses_itself: "Recipe uses itself",
  no_servings: "Recipe has no servings",
  no_yield: "That recipe doesn't say how much it makes",
  no_quantity: "No amount",
};

export function RecipeList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<RecipeSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    api<RecipeSummary[]>("/kitchen/recipes").then(setItems, (e: Error) => setError(e.message));
  }, []);
  const shown = (items ?? []).filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <ScreenHeader kicker={items ? `${items.length} ${items.length === 1 ? "recipe" : "recipes"}` : "Loading…"} title="Recipes" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <TextField label="Find a recipe" type="search" value={q} onChange={setQ} />
        {shown.map((r) => (
          <LinkLine
            key={r.id}
            href={`#recipes/${r.id}`}
            onOpen={() => go(`recipes/${r.id}`)}
            label={<strong>{r.name}</strong>}
            sub={`${qty(r.servings)} servings`}
            {...(seesCosts(role) ? { status: r.incompleteLines ? ("attention" as const) : ("good" as const) } : {})}
            value={
              seesCosts(role) ? (
                r.incompleteLines ? (
                  <Missing>Price missing</Missing>
                ) : (
                  <>
                    {money(r.perServingCents, currency)}
                    <span className="fc-line__sub">per serving</span>
                  </>
                )
              ) : (
                ""
              )
            }
          />
        ))}
        {items && shown.length === 0 ? <p>{items.length === 0 ? "No recipes yet." : `Nothing matches "${q}".`}</p> : null}
        {editsRecipes(role) ? (
          <Actions>
            <Button onClick={() => go("recipes/new")}>Add a recipe</Button>
            {editsPrices(role) ? (
              <Button variant="secondary" onClick={() => go("recipes/import")}>
                Import recipes
              </Button>
            ) : null}
          </Actions>
        ) : null}
        {seesCosts(role) && items?.length ? (
          <Actions>
            <ButtonLink href={costReportHref("recipes")} download>
              Download recipe costs (CSV)
            </ButtonLink>
          </Actions>
        ) : null}
      </Body>
    </>
  );
}

export function RecipeDetail({ id, currency, role, go }: { id: string; currency: string; role: string; go: (path: string) => void }) {
  const [r, setR] = useState<RecipeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<RecipeView>(`/kitchen/recipes/${id}`).then(setR, (e: Error) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <Body>
        <Notice tone="error">{error}</Notice>
      </Body>
    );
  if (!r)
    return (
      <Body>
        <p>Loading…</p>
      </Body>
    );
  const t = r.totals;
  return (
    <>
      <ScreenHeader
        kicker={`Recipe, ${qty(r.servings)} servings${r.yield ? `, makes ${qty(r.yield.qty)} ${r.yield.unit}` : ""}`}
        title={r.name}
      />
      <Body>
        <PhotoGallery ids={r.photos ?? []} />
        {t ? (
          <Figure
            value={money(t.perServingCents, currency)}
            caption={
              <>
                per serving
                <br />
                {money(t.totalCents, currency)} for the batch
              </>
            }
          />
        ) : null}
        {t?.incompleteLines ? <Notice>Some lines have no usable price, so this cost is too low. Fix the lines marked below.</Notice> : null}
        {r.lines.map((l) => (
          <Line
            key={l.id}
            {...(t ? { status: l.costCents == null ? ("attention" as const) : ("good" as const) } : {})}
            label={`${qty(l.qty)} ${l.unit === SERVING ? (l.qty === 1 ? "serving" : "servings") : l.unit} ${l.name}`}
            {...(l.yieldPercent ? { sub: `${qty(l.yieldPercent)}% usable after prep` } : {})}
            value={
              t ? l.costCents == null ? <Missing>{PROBLEM[l.problem ?? ""] ?? "No price"}</Missing> : money(l.costCents, currency) : ""
            }
          />
        ))}
        {t ? <CostTrend path={`/kitchen/recipes/${id}/cost-trend`} currency={currency} per="per serving" /> : null}
        <Labels labels={r.labels} per="serving" />
        {r.steps.length ? (
          <>
            <h2 className="fc-h2">Method</h2>
            <ol className="fc-method">
              {r.steps.map((s, i) => (
                <li key={i}>
                  <p>{s.text}</p>
                  {s.imageId ? <StepPhoto id={s.imageId} step={i + 1} /> : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {editsRecipes(role) ? (
          <Actions>
            <Button onClick={() => go(`recipes/${id}/edit`)}>Edit recipe</Button>
          </Actions>
        ) : null}
        {editsPrices(role) ? (
          <DeleteButton
            label="Delete this recipe"
            confirm={`Yes, delete ${r.name}`}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/recipes/${id}`, { method: "DELETE" });
              offerUndo(`Deleted ${r.name}.`, out.batchId, `recipes/${id}`);
              go("recipes");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}

/** The unit of a line that takes servings of another recipe; any other unit there is an amount of what it makes. */
const SERVING = "serving";
/** Units that measure the same kind of thing (weight, volume, pieces) as `unit`. */
const sameKind = (unit: string) => (isUnit(unit) ? UNITS.filter((u) => UNIT_SIZES[u].kind === UNIT_SIZES[unit].kind) : []);

type Draft = { key: string; target: string; qty: string; unit: string; yieldPercent: string };
let draftKey = 0;
const blankLine = (): Draft => ({ key: String(++draftKey), target: "", qty: "", unit: "g", yieldPercent: "" });

export function RecipeEditor({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [name, setName] = useState("");
  const [servings, setServings] = useState("4");
  // How much the whole recipe makes; "" for the unit: not said.
  const [makes, setMakes] = useState({ qty: "", unit: "" });
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [lines, setLines] = useState<Draft[]>([blankLine()]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [groups, setGroups] = useState<{ value: string; label: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
    api<RecipeSummary[]>("/kitchen/recipes").then(
      (rs) => setRecipes(rs.filter((x) => x.id !== id)),
      () => {},
    );
    if (!id) return;
    api<RecipeView>(`/kitchen/recipes/${id}`).then(
      (r) => {
        setName(r.name);
        setServings(String(r.servings));
        setMakes(r.yield ? { qty: String(r.yield.qty), unit: r.yield.unit } : { qty: "", unit: "" });
        setSteps(r.steps.map((s) => newStep(s.text, s.imageId)));
        setPhotos(r.photos ?? []);
        setGroups(r.lines.filter((l) => l.groupId).map((l) => ({ value: `g:${l.groupId}`, label: `Any ${l.name}` })));
        setLines(
          r.lines.map((l) => ({
            key: String(++draftKey),
            target: l.ingredientId ? `i:${l.ingredientId}` : l.groupId ? `g:${l.groupId}` : `r:${l.subRecipeId}`,
            qty: String(l.qty),
            unit: l.unit,
            yieldPercent: l.yieldPercent ? String(l.yieldPercent) : "",
          })),
        );
      },
      (e: Error) => setErrors({ form: e.message }),
    );
  }, [id]);

  const targets = [
    { value: "", label: "Choose…" },
    // Supplies (cleaning products, packaging) are counted in stock but never go into a recipe.
    ...ingredients.filter((i) => i.kind !== "supply").map((i) => ({ value: `i:${i.id}`, label: i.name })),
    ...groups.filter((g, i, all) => all.findIndex((x) => x.value === g.value) === i),
    ...recipes.map((r) => ({ value: `r:${r.id}`, label: `Recipe: ${r.name}` })),
  ];
  const set = (key: string, patch: Partial<Draft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** Choosing a recipe starts the line in servings; choosing an ingredient after a recipe goes back to grams. */
  const pick = (l: Draft, target: string) =>
    set(l.key, { target, unit: target.startsWith("r:") ? SERVING : l.unit === SERVING || l.target.startsWith("r:") ? "g" : l.unit });
  /** A recipe can be used by servings, and by amount in the kind of unit it says it makes. */
  const unitsFor = (l: Draft) => {
    if (!l.target.startsWith("r:")) return UNITS.map((u) => ({ value: u as string, label: u as string }));
    const made = recipes.find((r) => `r:${r.id}` === l.target)?.yield;
    return [
      { value: SERVING, label: "servings" },
      ...(made ? sameKind(made.unit).map((u) => ({ value: u as string, label: u as string })) : []),
    ];
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Give the recipe a name.";
    const s = parseNumber(servings);
    if (s == null || s <= 0) errs.servings = "Enter how many servings it makes.";
    const made = parseNumber(makes.qty);
    if (makes.qty.trim() || makes.unit) {
      if (made == null || made <= 0) errs.yield = "Enter how much it makes, or clear both to leave it out.";
      else if (!makes.unit) errs.yield = "Choose the unit for how much it makes.";
    }
    const used = lines.filter((l) => l.target || l.qty.trim());
    // Errors go on the line as shown: blank lines are left out of what is sent, so count them here.
    const shownAt = (i: number) => lines.indexOf(used[i]!);
    const body = used.map((l, i) => {
      const n = parseNumber(l.qty);
      if (!l.target) errs[`lines.${shownAt(i)}`] = "Choose an ingredient or recipe.";
      else if (n == null || n <= 0) errs[`lines.${shownAt(i)}`] = "Enter an amount.";
      const [kind, ref] = l.target.split(":") as ["i" | "g" | "r", string];
      const y = parseNumber(l.yieldPercent);
      return kind === "r"
        ? { subRecipeId: ref, qty: n ?? 0, ...(l.unit !== SERVING ? { unit: l.unit } : {}) }
        : kind === "g"
          ? { groupId: ref, qty: n ?? 0, unit: l.unit, yieldPercent: y }
          : { ingredientId: ref, qty: n ?? 0, unit: l.unit, yieldPercent: y };
    });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const payload = {
      name,
      servings: s,
      yield: makes.unit && made ? { qty: made, unit: makes.unit } : null,
      lines: body,
      photos,
      steps: steps
        .filter((st) => st.text.trim() || st.imageId)
        .map((st) => ({ text: st.text.trim(), ...(st.imageId ? { imageId: st.imageId } : {}) })),
    };
    try {
      if (id) {
        await api(`/kitchen/recipes/${id}`, { method: "PUT", body: payload });
        go(`recipes/${id}`);
      } else {
        const r = await api<{ id: string }>("/kitchen/recipes", { method: "POST", body: payload });
        go(`recipes/${r.id}`);
      }
    } catch (err) {
      const field =
        err instanceof ApiError && err.field
          ? err.field
              .replace(/^yield\..*$/, "yield")
              .replace(/\.(qty|unit|yieldPercent)$/, "")
              .replace(/^lines\.(\d+)$/, (_, i: string) => `lines.${shownAt(Number(i))}`)
          : "form";
      setErrors({ [field]: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker="Recipe" title={id ? "Edit recipe" : "New recipe"} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField label="Name" value={name} onChange={setName} error={errors.name} required />
          <TextField label="Servings" value={servings} onChange={setServings} inputMode="decimal" error={errors.servings} />
          <div className="fc-row">
            <TextField
              label="Makes in all (optional)"
              value={makes.qty}
              onChange={(v) => setMakes((m) => ({ ...m, qty: v }))}
              inputMode="decimal"
              error={errors.yield}
              hint="For example 2.5 l of stock. Other recipes can then use part of it by weight or volume"
            />
            <SelectField
              label="Unit of what it makes"
              value={makes.unit}
              onChange={(v) => setMakes((m) => ({ ...m, unit: v }))}
              options={[{ value: "", label: "Not said" }, ...UNITS.map((u) => ({ value: u, label: u }))]}
            />
          </div>
          <h2 className="fc-h2">Ingredients</h2>
          {lines.map((l, i) => (
            <fieldset key={l.key} className="fc-lineedit">
              <legend>Line {i + 1}</legend>
              <SelectField
                label="Ingredient or recipe"
                value={l.target}
                onChange={(v) => pick(l, v)}
                options={targets}
                error={errors[`lines.${i}`]}
              />
              <div className="fc-row">
                <TextField
                  label={l.unit === SERVING ? "Servings" : "Amount"}
                  value={l.qty}
                  onChange={(v) => set(l.key, { qty: v })}
                  inputMode="decimal"
                />
                {unitsFor(l).length > 1 ? (
                  <SelectField label="Unit" value={l.unit} onChange={(v) => set(l.key, { unit: v })} options={unitsFor(l)} />
                ) : null}
              </div>
              {l.target.startsWith("r:") ? null : (
                <TextField
                  label="Usable after prep, % (optional)"
                  value={l.yieldPercent}
                  onChange={(v) => set(l.key, { yieldPercent: v })}
                  inputMode="decimal"
                  hint="For example 80 if a fifth is peeled or trimmed off"
                />
              )}
              <Button variant="secondary" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                Remove line {i + 1}
              </Button>
            </fieldset>
          ))}
          <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blankLine()])}>
            Add a line
          </Button>
          <h2 className="fc-h2">Method (optional)</h2>
          <StepsEditor steps={steps} onChange={setSteps} />
          <h2 className="fc-h2">Photos (optional)</h2>
          <PhotoEditor photos={photos} onChange={setPhotos} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save recipe"}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? `recipes/${id}` : "recipes")}>
              Cancel
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
