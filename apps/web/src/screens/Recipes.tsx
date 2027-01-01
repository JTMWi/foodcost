import { lazy, Suspense, useEffect, useState, type FormEvent } from "react";
import {
  useLeaveWarning,
  Actions,
  Arranged,
  Body,
  Button,
  ButtonLink,
  Check,
  Figure,
  FilterChips,
  Line,
  LinkLine,
  Missing,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  useRecord,
  useAttemptId,
  couldNotTellIfSaved,
  unitShort,
  type PagePart,
} from "@foodcost/ui";
import { newStep, PhotoEditor, PhotoGallery, StepPhoto, StepsEditor, type StepDraft } from "./Photos.tsx";
import {
  api,
  ApiError,
  costReportHref,
  countsStock,
  editsPrices,
  editsRecipes,
  organizesCookbooks,
  givesTasks,
  plansProduction,
  seesCosts,
} from "../api.ts";
import { isUnit, scaleAmount, scaleFactor, UNITS as UNIT_SIZES } from "@foodcost/costing";
import { money, parseNumber, qty, unitOptions, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import { GapIcons, IngredientFold, LineMark, Labels, type LabelView, type LineAllergens, type LineGaps } from "./Labels.tsx";
import { Tick, useTicks } from "../cooking.tsx";
import { CostTrend } from "./PriceHistory.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import { PutAwayField, readPlaces, type Places } from "../put-away.tsx";
import { UsageNotice, type UsageResult } from "../usage-notice.tsx";
import en from "../locales/en/recipes.json";

const t = textsOf("web", en);

interface RecipeSummary {
  id: string;
  name: string;
  servings: number;
  yield: { qty: number; unit: string } | null;
  perServingCents?: number | null;
  incompleteLines?: number;
  foodCostPercent?: number | null;
  foodCostWhy?: "no_dish" | "no_price" | "mixed";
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
  /** What the ingredient usually yields; a line with no yield of its own takes it. */
  usualYieldPercent?: number | null;
  note: string | null;
  costCents?: number | null;
  problem?: string;
  priceUnit?: string;
  /** Only while the business has the allergen display on. */
  allergens?: LineAllergens;
  /** What the line lacks: unchecked allergens, nutrition left out of the numbers. */
  gaps?: LineGaps;
}
interface RecipeView {
  id: string;
  name: string;
  servings: number;
  yield: { qty: number; unit: string } | null;
  steps: { text: string; imageId?: string; handsOnMin?: number; restMin?: number }[];
  photos?: string[];
  lines: RecipeLineView[];
  totals?: { totalCents: number; incompleteLines: number; perServingCents: number | null };
  labels: LabelView;
}

/** Why a line has no cost, in words that say what to change. */
const whyMissing = (l: RecipeLineView): string => {
  if (l.problem === "units_differ" && l.priceUnit)
    return t("recipes.unitsDifferFix", { unit: unitShort(l.unit), priceUnit: unitShort(l.priceUnit) });
  return PROBLEM()[l.problem ?? ""] ?? t("recipes.noPrice");
};

const PROBLEM = (): Record<string, string> => ({
  no_price: t("recipes.noPriceYet"),
  units_differ: t("recipes.unitsDonTMatchThePrice"),
  unknown_unit: t("recipes.unknownUnit"),
  recipe_missing: t("recipes.recipeMissing"),
  recipe_uses_itself: t("recipes.recipeUsesItself"),
  no_servings: t("recipes.recipeHasNoServings"),
  no_yield: t("recipes.thatRecipeDoesnTSayHow"),
  no_quantity: t("recipes.noAmount"),
});

export function RecipeList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<RecipeSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [allergenList, setAllergenList] = useState(false);
  const [books, setBooks] = useState<{ id: string; name: string; recipeIds: string[] }[]>([]);
  const [book, setBook] = useState<string>("all");
  // Recipes ticked to go onto a cookbook together, and the cookbook chosen for them.
  const [picked, setPicked] = useState<string[]>([]);
  const [target, setTarget] = useState("");
  const [adding, setAdding] = useState(false);
  const load = () => {
    api<typeof books>("/kitchen/cookbooks").then(setBooks, () => {});
  };
  useEffect(() => {
    api<RecipeSummary[]>("/kitchen/recipes").then(setItems, (e: Error) => setError(e.message));
    // Cookbooks only filter the list: a failed answer leaves the list whole.
    api<typeof books>("/kitchen/cookbooks").then(setBooks, () => {});
    // The allergen list is offered only while the business has the display on; a failed answer just leaves it out.
    api<{ allergenDisplay?: boolean }>("/kitchen/options").then(
      (o) => setAllergenList(!!o.allergenDisplay),
      () => {},
    );
  }, []);
  const inBook = (id: string) =>
    book === "all"
      ? true
      : book === "none"
        ? !books.some((b) => b.recipeIds.includes(id))
        : !!books.find((b) => b.id === book)?.recipeIds.includes(id);
  const shown = (items ?? []).filter((r) => r.name.toLowerCase().includes(q.trim().toLowerCase())).filter((r) => inBook(r.id));
  const hasCostReport = seesCosts(role) && !!items?.length;
  const mayPick = organizesCookbooks(role) && books.length > 0;
  const allShownPicked = shown.length > 0 && shown.every((r) => picked.includes(r.id));
  const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const pickAllShown = () =>
    setPicked((p) =>
      allShownPicked
        ? p.filter((id) => !shown.some((r) => r.id === id))
        : [...p, ...shown.map((r) => r.id).filter((id) => !p.includes(id))],
    );
  const targetBook = books.find((b) => b.id === target);
  async function addPicked() {
    if (!targetBook) return;
    setAdding(true);
    setError(null);
    try {
      const done = await api<{ added: number; batchId: string }>(`/kitchen/cookbooks/${targetBook.id}/recipes`, {
        method: "POST",
        body: { recipeIds: picked },
      });
      offerUndo(t("recipes.addedToCookbook", { count: done.added, name: targetBook.name }), done.batchId);
      setPicked([]);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  }
  // The search box and the cookbook row go to the page part by name: the business's template says where they stand.
  const pieces: PagePart[] = [
    { block: "search", node: <TextField label={t("recipes.findARecipe")} type="search" value={q} onChange={setQ} /> },
    ...(books.length
      ? [
          {
            block: "filterRow" as const,
            node: (
              <FilterChips
                label={t("recipes.cookbooks")}
                value={book}
                onChange={setBook}
                options={[
                  { value: "all", label: t("recipes.allRecipes") },
                  ...books.map((b) => ({ value: b.id, label: b.name })),
                  { value: "none", label: t("recipes.noCookbook") },
                ]}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <ScreenHeader
        kicker={items ? t("recipes.recipes", { count: items.length }) : t("recipes.loading")}
        title={t("recipes.recipes2")}
        actionMenu={
          editsRecipes(role) || organizesCookbooks(role) || hasCostReport ? (
            <>
              {editsRecipes(role) ? <Button onClick={() => go("recipes/new")}>{t("recipes.addARecipe")}</Button> : null}
              {editsRecipes(role) && editsPrices(role) ? (
                <Button variant="secondary" onClick={() => go("recipes/import")}>
                  {t("recipes.importRecipes")}
                </Button>
              ) : null}
              {organizesCookbooks(role) ? (
                <Button variant="secondary" onClick={() => go("recipes/cookbooks")}>
                  {t("recipes.manageCookbooks")}
                </Button>
              ) : null}
              {hasCostReport ? (
                <ButtonLink href={costReportHref("recipes", book)} download>
                  {book === "all" ? t("recipes.downloadRecipeCostsCsv") : t("recipes.downloadCookbookCostsCsv")}
                </ButtonLink>
              ) : null}
            </>
          ) : undefined
        }
      />
      <Arranged kind="staff" page="list" parts={pieces}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {mayPick && shown.length ? <Check label={t("recipes.selectAllShown")} checked={allShownPicked} onChange={pickAllShown} /> : null}
        {mayPick && picked.length ? (
          <div className="fc-pickbar">
            <SelectField
              label={t("recipes.addTickedTo", { count: picked.length })}
              value={target}
              onChange={setTarget}
              options={[{ value: "", label: t("recipes.chooseCookbook") }, ...books.map((b) => ({ value: b.id, label: b.name }))]}
            />
            <Button variant="secondary" disabled={adding || !targetBook} onClick={() => void addPicked()}>
              {t("recipes.addToCookbook", { count: picked.length })}
            </Button>
          </div>
        ) : null}
        {shown.map((r) => (
          <div key={r.id} className={mayPick ? "fc-pickrow" : undefined}>
            {mayPick ? (
              <Check bare label={t("recipes.pick", { name: r.name })} checked={picked.includes(r.id)} onChange={() => flip(r.id)} />
            ) : null}
            <LinkLine
              href={`#recipes/${r.id}`}
              onOpen={() => go(`recipes/${r.id}`)}
              label={<strong>{r.name}</strong>}
              sub={t("recipes.servings", { servings: qty(r.servings) })}
              {...(seesCosts(role)
                ? {
                    status: r.incompleteLines ? ("attention" as const) : ("good" as const),
                    statusLabel: r.incompleteLines ? t("recipes.priceIncomplete") : t("recipes.priceComplete"),
                  }
                : {})}
              value={
                seesCosts(role) ? (
                  r.incompleteLines ? (
                    <>
                      <Missing>{t("recipes.priceMissing")}</Missing>
                      <span className="fc-line__sub">{t("recipes.linesMissing", { count: r.incompleteLines })}</span>
                    </>
                  ) : (
                    <>
                      {money(r.perServingCents, currency)}
                      <span className="fc-line__sub">{t("recipes.perServing")}</span>
                    </>
                  )
                ) : (
                  ""
                )
              }
            />
          </div>
        ))}
        {items && shown.length === 0 ? <p>{items.length === 0 ? t("recipes.noRecipesYet") : t("recipes.nothingMatches", { q })}</p> : null}
        {plansProduction(role) ? (
          <Suspense fallback={null}>
            <AsksWaiting go={go} />
          </Suspense>
        ) : null}
        {allergenList ? (
          <Actions>
            <Button variant="secondary" onClick={() => go("recipes/allergens")}>
              {t("recipes.allergensOfIngredients")}
            </Button>
          </Actions>
        ) : null}
      </Arranged>
    </>
  );
}

export function RecipeDetail({ id, currency, role, go }: { id: string; currency: string; role: string; go: (path: string) => void }) {
  const [r, setR] = useState<RecipeView | null>(null);
  const ticks = useTicks(id);
  const [error, setError] = useState<string | null>(null);
  // null = not touched yet: the box then shows what the recipe is for. Cleared by hand it is "" and the saved amounts show.
  const [typed, setWant] = useState<string | null>(null);
  useEffect(() => {
    api<RecipeView>(`/kitchen/recipes/${id}`).then(setR, (e: Error) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <Body>
        <Notice tone="error" toast>
          {error}
        </Notice>
      </Body>
    );
  if (!r)
    return (
      <Body>
        <p>{t("recipes.loading")}</p>
      </Body>
    );
  const want = typed ?? qty(r.servings);
  const totals = r.totals;
  // Scaling only changes what is shown here: the saved recipe stays as it is.
  const wanted = parseNumber(want);
  const factor = wanted == null ? null : scaleFactor(r.servings, wanted);
  const f = factor ?? 1;
  const scaled = factor != null && factor !== 1;
  const servingsNow = r.servings * f;
  // Worked out before the lines are drawn: they are drawn inside the fold, after the note below them is decided.
  const roughPieces = r.lines.some((l) => scaleAmount(l.qty, l.unit, f).roughPieces);
  const shownAmount = (n: number, unit: string) => scaleAmount(n, unit, f).qty;
  return (
    <>
      <ScreenHeader
        kicker={
          r.yield
            ? t("recipes.makes", { servings: qty(servingsNow), qty: qty(r.yield.qty * f), unit: unitShort(r.yield.unit) })
            : t("recipes.recipeServings", { servings: qty(servingsNow) })
        }
        title={r.name}
      />
      <Arranged
        kind="staff"
        page="detail"
        parts={
          totals
            ? [
                {
                  block: "figuresStrip",
                  node: (
                    <Figure
                      value={money(totals.perServingCents, currency)}
                      caption={
                        <>
                          {t("recipes.perServing")}
                          <br />
                          {t("recipes.forTheBatch", { totalCents: money(totals.totalCents * f, currency) })}
                        </>
                      }
                    />
                  ),
                },
              ]
            : []
        }
      >
        <PhotoGallery ids={r.photos ?? []} />
        <div className="fc-scale">
          <TextField
            label={t("recipes.servingsINeed")}
            value={want}
            onChange={setWant}
            inputMode="decimal"
            hint={
              scaled
                ? t("recipes.scaledHint", { servings: qty(r.servings), factor: qty(f) })
                : t("recipes.scaleHint", { servings: qty(r.servings) })
            }
            error={want.trim() && factor == null ? t("recipes.scaleNeedsNumber") : undefined}
          />
          <div className="fc-chips">
            {[0.5, 2, 3].map((m) => (
              <button
                key={m}
                type="button"
                className="fc-chip"
                aria-pressed={want === qty(r.servings * m)}
                onClick={() => setWant(qty(r.servings * m))}
              >
                {t("recipes.times", { factor: qty(m) })}
              </button>
            ))}
            {want !== qty(r.servings) ? (
              <button type="button" className="fc-chip" onClick={() => setWant(null)}>
                {t("recipes.backToTheSavedAmounts")}
              </button>
            ) : null}
          </div>
        </div>
        {totals?.incompleteLines ? (
          <Notice>
            {t("recipes.someLinesHaveNoUsablePrice")}
            <ul className="fc-missing-lines">
              {r.lines
                .filter((l) => l.costCents == null)
                .map((l) => (
                  <li key={l.id}>{t("recipes.missingLine", { name: l.name, why: whyMissing(l) })}</li>
                ))}
            </ul>
          </Notice>
        ) : null}
        <div className="fc-chips">
          <Suspense fallback={null}>
            <KeepScreenOn />
          </Suspense>
          {ticks.count ? (
            <button type="button" className="fc-chip" onClick={ticks.clear}>
              {t("recipes.clearTicks")}
            </button>
          ) : null}
        </div>
        <IngredientFold title={t("recipes.ingredients", { count: r.lines.length })} gaps={r.lines.map((l) => l.gaps)}>
          {(showNutrition) =>
            r.lines.map((l) => (
              <Line
                key={l.id}
                {...(totals ? { status: l.costCents == null ? ("attention" as const) : ("good" as const) } : {})}
                label={
                  <Tick
                    ticks={ticks}
                    id={l.id}
                  >{`${qty(shownAmount(l.qty, l.unit))} ${l.unit === SERVING ? t("recipes.servings2", { count: shownAmount(l.qty, l.unit) }) : unitShort(l.unit)} ${l.name}`}</Tick>
                }
                {...(l.yieldPercent || l.usualYieldPercent || l.allergens || l.gaps?.allergens || (showNutrition && l.gaps?.nutrition)
                  ? {
                      sub: (
                        <>
                          {l.yieldPercent
                            ? t("recipes.yieldShown", { yieldPercent: qty(l.yieldPercent) })
                            : l.usualYieldPercent
                              ? t("recipes.yieldFromIngredient", { yieldPercent: qty(l.usualYieldPercent) })
                              : null}
                          {l.allergens ? <LineMark a={l.allergens} /> : null}
                          <GapIcons gaps={l.gaps} nutrition={showNutrition} />
                        </>
                      ),
                    }
                  : {})}
                value={totals ? l.costCents == null ? <Missing>{whyMissing(l)}</Missing> : money(l.costCents * f, currency) : ""}
              />
            ))
          }
        </IngredientFold>
        {scaled && roughPieces ? <Notice>{t("recipes.piecesRounded")}</Notice> : null}
        {totals ? <CostTrend path={`/kitchen/recipes/${id}/cost-trend`} currency={currency} per="serving" /> : null}
        <Labels
          labels={r.labels}
          per="serving"
          go={go}
          role={role}
          count={new Set(r.lines.map((l) => l.ingredientId ?? l.groupId ?? l.subRecipeId)).size}
        />
        {r.steps.length ? (
          <>
            <h2 className="fc-h2">{t("recipes.method")}</h2>
            <ol className="fc-method">
              {r.steps.map((s, i) => (
                <li key={i}>
                  <Tick ticks={ticks} id={`step${i}`}>
                    {s.text}
                  </Tick>
                  {s.imageId ? <StepPhoto id={s.imageId} step={i + 1} /> : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
        <Suspense fallback={null}>
          <RecipeCookbooks recipeId={id} role={role} />
        </Suspense>
        {countsStock(role) ? <ReadyMade id={id} /> : null}
        {countsStock(role) ? <MepForm id={id} servings={servingsNow} /> : null}
        {plansProduction(role) || countsStock(role) ? (
          <Suspense fallback={null}>
            <PlanToMake
              id={id}
              servings={servingsNow}
              canGive={givesTasks(role)}
              canPlan={plansProduction(role)}
              canFinish={countsStock(role)}
            />
          </Suspense>
        ) : null}
        {editsRecipes(role) ? (
          <Actions>
            <Button variant={countsStock(role) ? "secondary" : "primary"} onClick={() => go(`recipes/${id}/edit`)}>
              {t("recipes.editRecipe")}
            </Button>
          </Actions>
        ) : null}
        {editsPrices(role) ? (
          <DeleteButton
            label={t("recipes.deleteThisRecipe")}
            confirm={t("recipes.yesDelete", { name: r.name })}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/recipes/${id}`, { method: "DELETE" });
              offerUndo(t("recipes.deleted", { name: r.name }), out.batchId, `recipes/${id}`);
              go("recipes");
            }}
          />
        ) : null}
      </Arranged>
    </>
  );
}

// Planning a batch is used now and then, so it is fetched when a recipe is opened, not with the first script.
const KeepScreenOn = lazy(() => import("../keep-screen-on.tsx").then((m) => ({ default: m.KeepScreenOn })));
const RecipeCookbooks = lazy(() => import("./Cookbooks.tsx").then((m) => ({ default: m.RecipeCookbooks })));
const AsksWaiting = lazy(() => import("./BatchAsks.tsx").then((m) => ({ default: m.AsksWaiting })));
const PlanToMake = lazy(() => import("./PlanToMake.tsx").then((m) => ({ default: m.PlanToMake })));

/** Records that the recipe was made (prepped): the amount starts at what the page shows and can be changed; the server takes the ingredients off stock. */
/** Tells the "ready-made in stock" line that stock was just recorded, so it reads the amount again. */
const STOCK_CHANGED = "fc-recipe-stock-changed";

/**
 * What is left of this recipe where the site keeps it ready-made: whole servings, rounded down, with the exact
 * amount beside it. Nothing is shown for a recipe that is not kept in stock.
 */
function ReadyMade({ id }: { id: string }) {
  const [left, setLeft] = useState<{ total: number; unit: string; servings?: number | null } | null>(null);
  useEffect(() => {
    const read = () =>
      api<{ items?: { recipeId?: string | null; total: number; unit: string; servings?: number | null }[] }>("/kitchen/stock").then(
        (v) => setLeft(v.items?.find((i) => i.recipeId === id) ?? null),
        () => setLeft(null),
      );
    void read();
    window.addEventListener(STOCK_CHANGED, read);
    return () => window.removeEventListener(STOCK_CHANGED, read);
  }, [id]);
  if (!left) return null;
  const exact = `${qty(left.total)} ${unitShort(left.unit)}`;
  return left.servings == null ? (
    <Line label={t("recipes.readyMade")} value={exact} />
  ) : (
    <Line
      label={t("recipes.readyMade")}
      sub={t("recipes.readyExact", { amount: exact })}
      value={t("recipes.readyServings", { count: left.servings })}
    />
  );
}

function MepForm({ id, servings }: { id: string; servings: number }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ what: string; r: UsageResult; places: { id: string; name: string }[] } | null>(null);
  // Where it goes, for a recipe kept in stock ready-made at a site with more than one place.
  const [choice, setChoice] = useState<Places | null>(null);
  const [place, setPlace] = useState("");
  const attempt = useAttemptId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n <= 0) return setError(t("recipes.mepNeedsNumber"));
    setBusy(true);
    setError(null);
    try {
      const sent = { kind: "made", recipeId: id, qty: n, note: note || undefined, locationId: choice ? place || choice.first : undefined };
      const r = await api<UsageResult>("/kitchen/stock/used", { method: "POST", body: { ...sent, eventId: attempt.idFor(sent) } });
      attempt.settled();
      const places = await api<{ locations: { id: string; name: string }[] }>("/kitchen/stock").then(
        (v) => v.locations,
        () => [],
      );
      setDone({ what: t("recipes.mepDone", { servings: qty(n), count: n }), r, places });
      window.dispatchEvent(new Event(STOCK_CHANGED));
      setOpen(false);
      setNote("");
    } catch (err) {
      // No answer: it may have been saved, and trying again is safe. Any answer ends this attempt's id.
      if (err instanceof ApiError && err.status === 0) return setError(couldNotTellIfSaved());
      attempt.settled();
      setError(err instanceof Error ? err.message : t("recipes.mepFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {done ? <UsageNotice what={done.what} r={done.r} where={(l) => done.places.find((p) => p.id === l)?.name ?? ""} /> : null}
      {open ? (
        <form onSubmit={submit} noValidate>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          <TextField label={t("recipes.mepServings")} value={amount} onChange={setAmount} inputMode="decimal" hint={t("recipes.mepHint")} />
          <PutAwayField places={choice} value={place} onChange={setPlace} />
          <TextField label={t("recipes.mepNote")} value={note} onChange={setNote} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("recipes.mepSaving") : t("recipes.mepRecord")}
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              {t("recipes.mepCancel")}
            </Button>
          </Actions>
        </form>
      ) : (
        <Actions>
          <Button
            onClick={() => {
              setAmount(qty(servings));
              setError(null);
              setOpen(true);
              void readPlaces(id).then(setChoice);
            }}
          >
            {t("recipes.mepOpen")}
          </Button>
        </Actions>
      )}
    </>
  );
}

/** The unit of a line that takes servings of another recipe; any other unit there is an amount of what it makes. */
const SERVING = "serving";
/** Units that measure the same kind of thing (weight, volume, pieces) as `unit`. */
const sameKind = (unit: string) => (isUnit(unit) ? UNITS.filter((u) => UNIT_SIZES[u].kind === UNIT_SIZES[unit].kind) : []);

type Draft = { key: string; target: string; qty: string; unit: string; yieldPercent: string; usual?: number | null };
let draftKey = 0;
const blankLine = (): Draft => ({ key: String(++draftKey), target: "", qty: "", unit: "g", yieldPercent: "" });

/** Waits for the recipe before drawing the form (hardening plan 2.2): a form shown blank could be saved over the real recipe. */
export function RecipeEditor({ id, go }: { id: string | null; go: (path: string) => void }) {
  const record = useRecord(id ? () => api<RecipeView>(`/kitchen/recipes/${id}`) : null, id ?? "new");
  return <RecordGate record={record}>{(initial) => <RecipeEditorForm id={id} initial={initial} go={go} />}</RecordGate>;
}

function RecipeEditorForm({ id, initial, go }: { id: string | null; initial: RecipeView | null; go: (path: string) => void }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [servings, setServings] = useState(initial ? String(initial.servings) : "4");
  // How much the whole recipe makes; "" for the unit: not said.
  const [makes, setMakes] = useState(initial?.yield ? { qty: String(initial.yield.qty), unit: initial.yield.unit } : { qty: "", unit: "" });
  const [steps, setSteps] = useState<StepDraft[]>(() =>
    (initial?.steps ?? []).map((s) => newStep(s.text, s.imageId, s.handsOnMin, s.restMin)),
  );
  const [photos, setPhotos] = useState<string[]>(initial?.photos ?? []);
  const [lines, setLines] = useState<Draft[]>(() =>
    initial
      ? initial.lines.map((l) => ({
          key: String(++draftKey),
          target: l.ingredientId ? `i:${l.ingredientId}` : l.groupId ? `g:${l.groupId}` : `r:${l.subRecipeId}`,
          qty: String(l.qty),
          unit: l.unit,
          yieldPercent: l.yieldPercent ? String(l.yieldPercent) : "",
          usual: l.usualYieldPercent ?? null,
        }))
      : [blankLine()],
  );
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [groups] = useState<{ value: string; label: string }[]>(() =>
    (initial?.lines ?? []).filter((l) => l.groupId).map((l) => ({ value: `g:${l.groupId}`, label: t("recipes.any", { name: l.name }) })),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // The line that is adding a new ingredient by name, and what was typed.
  const [adding, setAdding] = useState<{ key: string; name: string; error?: string; busy?: boolean } | null>(null);

  // Only the pick lists are fetched here; the recipe itself is already in hand.
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
    api<RecipeSummary[]>("/kitchen/recipes").then(
      (rs) => setRecipes(rs.filter((x) => x.id !== id)),
      () => {},
    );
  }, [id]);

  const targets = [
    { value: "", label: t("recipes.choose") },
    // Supplies (cleaning products, packaging) are counted in stock but never go into a recipe.
    ...ingredients.filter((i) => i.kind !== "supply").map((i) => ({ value: `i:${i.id}`, label: i.name })),
    ...groups.filter((g, i, all) => all.findIndex((x) => x.value === g.value) === i),
    ...recipes.map((r) => ({ value: `r:${r.id}`, label: t("recipes.recipe", { name: r.name }) })),
  ];
  const set = (key: string, patch: Partial<Draft>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  /** Choosing a recipe starts the line in servings; choosing an ingredient after a recipe goes back to grams. */
  const pick = (l: Draft, target: string) =>
    set(l.key, { target, unit: target.startsWith("r:") ? SERVING : l.unit === SERVING || l.target.startsWith("r:") ? "g" : l.unit });
  /** Makes an ingredient from just its name (no price needed, and a cook may do it) and puts it on the line. */
  /** What the chosen ingredient usually yields: from the list for an ingredient, from the saved line for a group. */
  function usualFor(l: Draft): number | null {
    if (l.target.startsWith("i:")) return (ingredients.find((x) => `i:${x.id}` === l.target)?.yieldPercent ?? null) || null;
    return l.target.startsWith("g:") ? (l.usual ?? null) : null;
  }

  async function addIngredient(l: Draft) {
    const name = adding?.name.trim() ?? "";
    if (!name) return setAdding({ key: l.key, name: "", error: t("recipes.giveTheIngredientAName") });
    setAdding({ key: l.key, name, busy: true });
    try {
      const made = await api<{ id: string }>("/kitchen/ingredients", { method: "POST", body: { name, kind: "food" } });
      setIngredients((all) => [...all, { id: made.id, name, category: null, kind: "food", archived: false } as unknown as Ingredient]);
      pick(l, `i:${made.id}`);
      setAdding(null);
    } catch (err) {
      setAdding({ key: l.key, name, error: err instanceof Error ? err.message : t("recipes.somethingWentWrong") });
    }
  }
  /** A recipe can be used by servings, and by amount in the kind of unit it says it makes. */
  const unitsFor = (l: Draft) => {
    if (!l.target.startsWith("r:")) return unitOptions();
    const made = recipes.find((r) => `r:${r.id}` === l.target)?.yield;
    return [
      { value: SERVING, label: t("recipes.servings4") },
      ...(made ? sameKind(made.unit).map((u) => ({ value: u as string, label: unitShort(u) })) : []),
    ];
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = t("recipes.giveTheRecipeAName");
    const s = parseNumber(servings);
    if (s == null || s <= 0) errs.servings = t("recipes.enterHowManyServingsItMakes");
    const made = parseNumber(makes.qty);
    if (makes.qty.trim() || makes.unit) {
      if (made == null || made <= 0) errs.yield = t("recipes.enterHowMuchItMakesOr");
      else if (!makes.unit) errs.yield = t("recipes.chooseTheUnitForHowMuch");
    }
    const used = lines.filter((l) => l.target || l.qty.trim());
    // Errors go on the line as shown: blank lines are left out of what is sent, so count them here.
    const shownAt = (i: number) => lines.indexOf(used[i]!);
    const body = used.map((l, i) => {
      const n = parseNumber(l.qty);
      if (!l.target) errs[`lines.${shownAt(i)}`] = t("recipes.chooseAnIngredientOrRecipe");
      else if (n == null || n <= 0) errs[`lines.${shownAt(i)}`] = t("recipes.enterAnAmount");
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
        .map((st) => ({
          text: st.text.trim(),
          ...(st.imageId ? { imageId: st.imageId } : {}),
          ...(Number(st.handsOn) > 0 ? { handsOnMin: Number(st.handsOn) } : {}),
          ...(Number(st.rest) > 0 ? { restMin: Number(st.rest) } : {}),
        })),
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
      setErrors({ [field]: err instanceof Error ? err.message : t("recipes.somethingWentWrong") });
    } finally {
      setBusy(false);
    }
  }

  const leave = useLeaveWarning();
  return (
    <>
      <ScreenHeader kicker={t("recipes.recipe2")} title={id ? t("recipes.editRecipe") : t("recipes.newRecipe")} />
      <Body>
        <form onSubmit={submit} noValidate {...leave}>
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
          <TextField label={t("recipes.name")} value={name} onChange={setName} error={errors.name} required />
          <TextField
            label={t("recipes.servings3")}
            value={servings}
            onChange={setServings}
            inputMode="decimal"
            error={errors.servings}
            required
          />
          <div className="fc-row">
            <TextField
              label={t("recipes.makesInAllOptional")}
              value={makes.qty}
              onChange={(v) => setMakes((m) => ({ ...m, qty: v }))}
              inputMode="decimal"
              error={errors.yield}
              hint={t("recipes.forExample25LOf")}
            />
            <SelectField
              label={t("recipes.unitOfWhatItMakes")}
              value={makes.unit}
              onChange={(v) => setMakes((m) => ({ ...m, unit: v }))}
              options={[{ value: "", label: t("recipes.notSaid") }, ...unitOptions()]}
            />
          </div>
          <h2 className="fc-h2">{t("recipes.ingredients")}</h2>
          {lines.map((l, i) => (
            <fieldset key={l.key} className="fc-lineedit">
              <legend>{t("recipes.line", { value: i + 1 })}</legend>
              <SelectField
                label={t("recipes.ingredientOrRecipe")}
                value={l.target}
                onChange={(v) => pick(l, v)}
                options={targets}
                error={errors[`lines.${i}`]}
              />
              {adding?.key === l.key ? (
                <>
                  <TextField
                    label={t("recipes.nameOfTheNewIngredient")}
                    value={adding.name}
                    onChange={(v) => setAdding({ key: l.key, name: v })}
                    error={adding.error}
                    hint={t("recipes.noPriceNeededYouCanAddIt")}
                  />
                  <Actions>
                    <Button variant="secondary" disabled={adding.busy} onClick={() => addIngredient(l)}>
                      {t("recipes.addIngredient")}
                    </Button>
                    <Button variant="secondary" onClick={() => setAdding(null)}>
                      {t("recipes.cancel")}
                    </Button>
                  </Actions>
                </>
              ) : l.target.startsWith("r:") ? null : (
                <Button variant="secondary" onClick={() => setAdding({ key: l.key, name: "" })}>
                  {t("recipes.addANewIngredient")}
                </Button>
              )}
              <div className="fc-row">
                <TextField
                  label={l.unit === SERVING ? t("recipes.servings3") : t("recipes.amount")}
                  value={l.qty}
                  onChange={(v) => set(l.key, { qty: v })}
                  inputMode="decimal"
                  required
                />
                {unitsFor(l).length > 1 ? (
                  <SelectField label={t("recipes.unit")} value={l.unit} onChange={(v) => set(l.key, { unit: v })} options={unitsFor(l)} />
                ) : null}
              </div>
              {l.target.startsWith("r:") ? null : (
                <TextField
                  label={t("recipes.yieldOptional")}
                  value={l.yieldPercent}
                  onChange={(v) => set(l.key, { yieldPercent: v })}
                  inputMode="decimal"
                  hint={
                    usualFor(l) != null && l.yieldPercent.trim() === ""
                      ? t("recipes.yieldUsesIngredient", { yieldPercent: qty(usualFor(l)!) })
                      : t("recipes.forExample80IfAFifth")
                  }
                />
              )}
              <Button variant="secondary" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                {t("recipes.removeLine", { value: i + 1 })}
              </Button>
            </fieldset>
          ))}
          <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blankLine()])}>
            {t("recipes.addALine")}
          </Button>
          <h2 className="fc-h2">{t("recipes.methodOptional")}</h2>
          <StepsEditor steps={steps} onChange={setSteps} />
          <h2 className="fc-h2">{t("recipes.photosOptional")}</h2>
          <PhotoEditor photos={photos} onChange={setPhotos} />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("recipes.saving") : t("recipes.saveRecipe")}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? `recipes/${id}` : "recipes")}>
              {t("recipes.cancel")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
