import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField, ToggleChips, textsOf, useToast } from "@foodcost/ui";
import { api, ApiError, organizesCookbooks } from "../api.ts";
import { imageUrl } from "./Photos.tsx";
import { parseNumber, unitOptions } from "../format.ts";
import en from "../locales/en/import.json";

const t = textsOf("web", en);

interface Named {
  id: string;
  name: string;
  kind: "ingredient" | "group";
}
interface DraftLine {
  text: string;
  qty: number;
  unit: string;
  use: Named | null;
  newName: string;
  from: string;
  match: string;
  candidates: (Named & { score: number })[];
  note: string;
  approx: boolean;
}
interface Draft {
  source: { type: "url" | "mealie"; ref: string; url: string };
  name: string;
  servings: number | null;
  lines: DraftLine[];
  steps: string[];
  /** What each step's words seem to ask to wait for: a guess for the person to check. */
  stepWaits?: ({ restMin: number; phrase: string } | null)[];
  times?: { prepMin: number | null; cookMin: number | null; totalMin: number | null; waitingMin: number | null } | null;
  nutrition: unknown;
  description: string;
  alreadyImported: string | null;
  images?: { id: string; from: string }[];
  image?: string | null;
}
interface Settings {
  mealie: { url: string; tokenSet: boolean; configured: boolean };
  learned: number;
  editable: boolean;
}
interface MealieItem {
  id: string;
  slug: string;
  name: string;
  tags: string[];
  imported: boolean;
}

/** Editable copy of a draft: text fields stay text until the import. */
interface Edit {
  draft: Draft;
  name: string;
  servings: string;
  lines: { qty: string; unit: string; choice: string; newName: string }[];
  skip: boolean;
  image: string | null;
  /** Per step, minutes as typed: the work by hand, and the waiting that follows (guessed from the text). */
  hands: string[];
  waits: string[];
}

const choiceOf = (l: DraftLine) => (l.use ? `${l.use.kind}:${l.use.id}` : "new");
const errorText = (e: unknown) => (e instanceof Error ? e.message : t("import.somethingWentWrong"));

/** Import recipes from web pages or Mealie: read, check every line, then save. */
export function ImportScreen({ go, role = "viewer" }: { go: (path: string) => void; role?: string }) {
  const toast = useToast();
  const [step, setStep] = useState<"pick" | "check" | "done">("pick");
  const [urls, setUrls] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [mealie, setMealie] = useState<MealieItem[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [edits, setEdits] = useState<Edit[]>([]);
  const [readErrors, setReadErrors] = useState<{ ref: string; error: string }[]>([]);
  const [ingredients, setIngredients] = useState<Named[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [progress, setProgress] = useState<{ connected: string | null; done: number; total: number } | null>(null);
  const [result, setResult] = useState<{
    recipes: { id: string; name: string }[];
    newIngredients: string[];
    batchId: string;
    nutritionFilled?: { ingredient: string; from: string; database: string }[];
    nutritionMissing?: string[];
  } | null>(null);
  const [autoNutrition, setAutoNutrition] = useState<"yes" | "no">("yes");
  // Cookbooks to put every recipe of this import on; offered only to whoever may arrange them, and only once a business has some.
  const [books, setBooks] = useState<{ id: string; name: string }[]>([]);
  const [onBooks, setOnBooks] = useState<string[]>([]);

  useEffect(() => {
    if (organizesCookbooks(role)) api<{ id: string; name: string }[]>("/kitchen/cookbooks").then(setBooks, () => {});
  }, [role]);

  useEffect(() => {
    api<Settings>("/kitchen/import/settings").then(setSettings, (e) => setError(errorText(e)));
    api<{ id: string; name: string }[]>("/kitchen/ingredients").then(
      (l) => setIngredients(l.map((i) => ({ id: i.id, name: i.name, kind: "ingredient" as const }))),
      () => {},
    );
  }, []);

  async function loadMealie() {
    setBusy(true);
    setError(null);
    try {
      setMealie(await api<MealieItem[]>("/kitchen/import/mealie/recipes"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function read() {
    const jobs = [
      ...picked.map((x) => ({ mealie: [x], urls: [] as string[] })),
      ...urls
        .split(/\s+/)
        .filter(Boolean)
        .map((u) => ({ mealie: [], urls: [u] })),
    ];
    if (jobs.length > 25) {
      setError(t("import.pickAtMost25AtA"));
      return;
    }
    setBusy(true);
    setError(null);
    setProgress(null);
    try {
      // Mealie first: the connection is checked on its own, so a wrong address or token shows at once.
      let connected: string | null = null;
      if (picked.length) {
        setProgress({ connected: null, done: 0, total: jobs.length });
        const about = await api<{ ok: boolean; version?: string; user?: string; error?: string }>("/kitchen/import/mealie/test", {
          method: "POST",
        });
        if (!about.ok) throw new Error(about.error ?? t("import.theConnectionFailed"));
        connected = about.user
          ? t("import.connectedToMealieAs", { version: about.version ?? "", user: about.user })
          : t("import.connectedToMealieAsYou", { version: about.version ?? "" });
      }
      // One recipe per request, three at a time, so the number of recipes read so far is real.
      const parts: ({ drafts: Draft[]; errors: { ref: string; error: string }[] } | null)[] = jobs.map(() => null);
      let done = 0;
      let next = 0;
      setProgress({ connected, done, total: jobs.length });
      const worker = async () => {
        while (next < jobs.length) {
          const i = next++;
          try {
            parts[i] = await api<{ drafts: Draft[]; errors: { ref: string; error: string }[] }>("/kitchen/import/preview", {
              method: "POST",
              body: jobs[i],
            });
          } catch (err) {
            parts[i] = { drafts: [], errors: [{ ref: jobs[i]!.mealie[0] ?? jobs[i]!.urls[0] ?? "", error: errorText(err) }] };
          }
          done++;
          setProgress({ connected, done, total: jobs.length });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      const r = {
        drafts: parts.flatMap((x) => x?.drafts ?? []),
        errors: parts.flatMap((x) => x?.errors ?? []),
      };
      setReadErrors(r.errors);
      setEdits(
        r.drafts.map((d) => ({
          draft: d,
          name: d.name,
          servings: d.servings ? String(d.servings) : "",
          skip: !!d.alreadyImported,
          image: d.image ?? null,
          hands: d.steps.map(() => ""),
          waits: d.steps.map((_, i) => (d.stepWaits?.[i] ? String(d.stepWaits[i]!.restMin) : "")),
          lines: d.lines.map((l) => ({ qty: l.qty ? String(l.qty) : "", unit: l.unit, choice: choiceOf(l), newName: l.newName })),
        })),
      );
      setStep("check");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  // After a refused save, the first recipe with something missing gets the focus (and so comes into view).
  useEffect(() => {
    if (tried) document.querySelector<HTMLElement>(".fc-draft [aria-invalid='true']")?.focus();
  }, [tried, error]);

  async function save() {
    setTried(true);
    const chosen = edits.filter((x) => !x.skip);
    for (const x of chosen) {
      const s = parseNumber(x.servings);
      if (!x.name.trim()) return setError(t("import.everyRecipeNeedsAName"));
      if (s == null || s <= 0) return setError(t("import.enterHowManyServingsMakes", { name: x.name }));
    }
    setBusy(true);
    setError(null);
    // Saving many recipes takes a while (prices, nutrition lookups): say so, wherever the person is on the page.
    const working = toast.working(t("import.savingRecipesThisCanTakeA", { count: chosen.length }));
    try {
      const drafts = chosen.map((x) => ({
        source: x.draft.source,
        name: x.name,
        servings: parseNumber(x.servings),
        steps: x.draft.steps,
        stepTimes: x.draft.steps.map((_, i) => ({
          ...(Number(x.hands[i]) > 0 ? { handsOnMin: Number(x.hands[i]) } : {}),
          ...(Number(x.waits[i]) > 0 ? { restMin: Number(x.waits[i]) } : {}),
        })),
        nutrition: x.draft.nutrition,
        imageId: x.image,
        lines: x.draft.lines.map((l, i) => {
          const e = x.lines[i]!;
          const [kind, id] = e.choice.split(":") as ["ingredient" | "group" | "new", string];
          return {
            text: l.text,
            qty: parseNumber(e.qty) ?? 0,
            unit: e.unit,
            use: kind === "new" ? null : { id, kind },
            newName: e.newName,
            from: l.from,
          };
        }),
      }));
      setResult(
        await api("/kitchen/import/commit", {
          method: "POST",
          body: { drafts, autoNutrition: autoNutrition === "yes", ...(onBooks.length ? { cookbookIds: onBooks } : {}) },
        }),
      );
      setStep("done");
      toast.show(t("import.savedRecipes", { count: chosen.length }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorText(err));
    } finally {
      toast.dismiss(working);
      setBusy(false);
    }
  }

  async function undo() {
    if (!result) return;
    setBusy(true);
    try {
      await api(`/kitchen/history/${result.batchId}/undo`, { method: "POST" });
      go("recipes");
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  if (step === "done" && result) {
    return (
      <>
        <ScreenHeader kicker={t("import.recipes")} title={t("import.imported")} />
        <Body>
          <Notice>{t("import.savedRecipes", { count: result.recipes.length })}</Notice>
          {result.newIngredients.length ? (
            <section>
              <p>{t("import.addedToThePriceListWithout")}</p>
              <NutritionTable
                names={result.newIngredients}
                filled={result.nutritionFilled ?? []}
                checked={result.nutritionFilled !== undefined}
              />
              {result.nutritionFilled?.length ? <p className="fc-muted">{t("import.checkTheFilledInNutrition")}</p> : null}
            </section>
          ) : null}
          {result.recipes.map((r) => (
            <Line key={r.id} label={<a href={`#recipes/${r.id}`}>{r.name}</a>} value="" />
          ))}
          <Actions>
            <Button onClick={() => go("recipes")}>{t("import.backToRecipes")}</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void undo()}>
              {t("import.undoThisImport")}
            </Button>
          </Actions>
        </Body>
      </>
    );
  }

  if (step === "check") {
    const count = edits.filter((x) => !x.skip).length;
    return (
      <>
        <ScreenHeader
          kicker={t("import.import")}
          title={t("import.checkBeforeSaving")}
          actionMenu={
            <>
              {count ? (
                <Button disabled={busy} onClick={() => void save()}>
                  {busy ? t("import.saving") : t("import.saveRecipes", { n: count, count })}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => setStep("pick")}>
                {t("import.back")}
              </Button>
            </>
          }
        />
        <Body>
          {readErrors.map((x) => (
            <Notice key={x.ref} tone="error">
              {t("import.couldnTRead", { ref: x.ref, error: x.error })}
            </Notice>
          ))}
          {edits.length === 0 ? <p>{t("import.nothingCouldBeReadGoBack")}</p> : null}
          {edits.map((x, di) => (
            <DraftEditor
              key={di}
              edit={x}
              ingredients={ingredients}
              showMissing={tried}
              onlyOne={edits.length === 1}
              onChange={(next) => setEdits((all) => all.map((y, i) => (i === di ? next : y)))}
            />
          ))}
          {count ? (
            <SelectField
              label={t("import.nutritionForNewIngredients")}
              value={autoNutrition}
              onChange={setAutoNutrition}
              options={[
                { value: "yes", label: t("import.lookItUpInUsdaAnd") },
                { value: "no", label: t("import.leaveItEmpty") },
              ]}
            />
          ) : null}
          {count && books.length ? (
            <ToggleChips
              label={t("import.putOnCookbooks")}
              value={onBooks}
              onChange={setOnBooks}
              options={books.map((b) => ({ value: b.id, label: b.name }))}
            />
          ) : null}
          {count && autoNutrition === "yes" ? <p className="fc-muted">{t("import.onlyForIngredientsThisImportAdds")}</p> : null}
          {error ? <SeenError message={error} /> : null}
        </Body>
      </>
    );
  }

  const shown = (mealie ?? []).filter((m) => !filter.trim() || m.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <>
      <ScreenHeader kicker={t("import.recipes")} title={t("import.importRecipes")} />
      <Body>
        <div>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : null}
          <div className="fc-field fc-space-above">
            <label htmlFor="urls">{t("import.webAddressesOfRecipePagesOne")}</label>
            <textarea
              id="urls"
              rows={4}
              value={urls}
              onChange={(e) => setUrls(e.target.value)}
              placeholder={"https://" /* the start of an address, not words */}
            />
          </div>
          <h2 className="fc-h2">{t("import.fromMealie")}</h2>
          {settings?.mealie.configured ? (
            mealie ? (
              <>
                <TextField label={t("import.findARecipe")} type="search" value={filter} onChange={setFilter} />
                <ul className="fc-checklist">
                  {shown.slice(0, 200).map((m) => (
                    <li key={m.slug}>
                      <label>
                        <input
                          type="checkbox"
                          checked={picked.includes(m.slug)}
                          onChange={(e) => setPicked((p) => (e.target.checked ? [...p, m.slug] : p.filter((s) => s !== m.slug)))}
                        />
                        <span>
                          {m.name}
                          {m.imported ? <span className="fc-block fc-muted">{t("import.importedBefore")}</span> : null}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {picked.length > 25 ? <Notice tone="error">{t("import.pickAtMost25AtA")}</Notice> : null}
              </>
            ) : (
              <Actions>
                <Button variant="secondary" disabled={busy} onClick={() => void loadMealie()}>
                  {t("import.showMyMealieRecipes")}
                </Button>
              </Actions>
            )
          ) : settings ? (
            settings.editable ? (
              <MealieSettings onSaved={setSettings} />
            ) : (
              <p>{t("import.askAnAdminToConnectYour")}</p>
            )
          ) : null}
          <Actions>
            <Button onClick={() => void read()} disabled={busy || (!urls.trim() && picked.length === 0) || picked.length > 25}>
              {busy ? t("import.reading") : t("import.readRecipes")}
            </Button>
            <Button variant="secondary" onClick={() => go("recipes")}>
              {t("import.cancel")}
            </Button>
          </Actions>
          {progress ? (
            <div className="fc-readprogress" role="status">
              {progress.connected ? (
                <p className="fc-readprogress-ok">
                  <span className="fc-checkmark" aria-hidden="true" />
                  {progress.connected}
                </p>
              ) : null}
              {progress.connected !== null || picked.length === 0 ? (
                <>
                  <progress max={progress.total} value={progress.done} aria-label={t("import.readingProgress")} />
                  <span>
                    {t("import.recipesReadPercent", {
                      percent: Math.round((progress.done / progress.total) * 100),
                      done: progress.done,
                      total: progress.total,
                    })}
                  </span>
                </>
              ) : (
                <p>{t("import.connectingToMealie")}</p>
              )}
            </div>
          ) : null}
        </div>
        {settings?.mealie.configured && settings.editable ? (
          <details className="fc-details">
            <summary>{t("import.mealieConnection")}</summary>
            <MealieSettings current={settings} onSaved={setSettings} />
          </details>
        ) : null}
      </Body>
    </>
  );
}

function DraftEditor({
  edit,
  ingredients,
  showMissing,
  onlyOne,
  onChange,
}: {
  edit: Edit;
  ingredients: Named[];
  showMissing: boolean;
  onlyOne: boolean;
  onChange: (e: Edit) => void;
}) {
  const d = edit.draft;
  const others = useMemo(() => [...ingredients].sort((a, b) => a.name.localeCompare(b.name)), [ingredients]);
  const setLine = (i: number, patch: Partial<Edit["lines"][number]>) =>
    onChange({ ...edit, lines: edit.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const timesNote = d.times ? (
    <p className="fc-muted">
      {t("import.timesStated", { prep: d.times.prepMin ?? "?", cook: d.times.cookMin ?? "?", total: d.times.totalMin ?? "?" })}
      {d.times.waitingMin ? ` ${t("import.timesWaiting", { waiting: d.times.waitingMin })}` : ""}
    </p>
  ) : null;
  return (
    <details className="fc-draft" open={onlyOne || !edit.skip || undefined}>
      <summary className="fc-draft__head">
        <span className="fc-draft__name">{edit.name || t("import.recipe")}</span>
        {edit.skip ? <span className="fc-muted">{t("import.leftOut")}</span> : null}
      </summary>
      {d.alreadyImported ? <Notice>{t("import.alreadyImportedAsItIsLeft", { alreadyImported: d.alreadyImported })}</Notice> : null}
      <SelectField
        label={t("import.include")}
        value={edit.skip ? "no" : "yes"}
        onChange={(v) => onChange({ ...edit, skip: v === "no" })}
        options={[
          { value: "yes", label: t("import.importThisRecipe") },
          { value: "no", label: t("import.leaveItOut") },
        ]}
      />
      {edit.skip ? null : (
        <>
          <div className="fc-draft__top">
            <div className="fc-draft__facts">
              <div className="fc-row">
                <TextField
                  label={t("import.name")}
                  value={edit.name}
                  onChange={(v) => onChange({ ...edit, name: v })}
                  error={showMissing && !edit.name.trim() ? t("import.everyRecipeNeedsAName") : null}
                  required
                />
                <TextField
                  label={t("import.servings")}
                  value={edit.servings}
                  onChange={(v) => onChange({ ...edit, servings: v })}
                  inputMode="decimal"
                  error={showMissing && !((parseNumber(edit.servings) ?? 0) > 0) ? t("import.enterServingsHere") : null}
                  {...(d.servings ? {} : { hint: t("import.theSourceDidnTSay") })}
                />
              </div>
              {timesNote}
              {d.steps.length ? (
                <p className="fc-lead">
                  {d.nutrition
                    ? t("import.andTheNutritionTheSourceStates", { count: d.steps.length })
                    : t("import.stepsInTheMethod", { count: d.steps.length })}
                </p>
              ) : null}
            </div>
            {d.images?.length ? (
              <fieldset className="fc-pickphoto fc-draft__photo">
                <legend>{d.images.length > 1 && !edit.image ? t("import.pickOne") : t("import.photo")}</legend>
                {d.images.map((im, k) => (
                  <label key={im.id} className="fc-pickphoto__option">
                    <input
                      type="radio"
                      name={`photo-${d.source.ref}`}
                      checked={edit.image === im.id}
                      onChange={() => onChange({ ...edit, image: im.id })}
                    />
                    <img src={imageUrl(im.id)} alt={t("import.pictureFrom", { value: k + 1, from: im.from })} loading="lazy" />
                  </label>
                ))}
                <label className="fc-pickphoto__option fc-pickphoto__none">
                  <input
                    type="radio"
                    name={`photo-${d.source.ref}`}
                    checked={!edit.image}
                    onChange={() => onChange({ ...edit, image: null })}
                  />
                  {t("import.noPhoto")}
                </label>
              </fieldset>
            ) : null}
          </div>
          <h3 className="fc-h2">{t("import.ingredients")}</h3>
          {d.lines.map((l, i) => {
            const e = edit.lines[i]!;
            const seen = new Set(l.candidates.map((c) => `${c.kind}:${c.id}`));
            const options = [
              { value: "new", label: t("import.newIngredient", { value: e.newName || l.from || t("import.unnamed") }) },
              ...l.candidates.map((c) => ({
                value: `${c.kind}:${c.id}`,
                label: c.kind === "group" ? t("import.group", { name: c.name }) : c.name,
              })),
              ...others.filter((o) => !seen.has(`ingredient:${o.id}`)).map((o) => ({ value: `ingredient:${o.id}`, label: o.name })),
            ];
            return (
              <fieldset key={i} className="fc-lineedit fc-linerow">
                <legend>{l.approx ? t("import.roughly", { text: l.text }) : l.text}</legend>
                <div className="fc-linerow__fields">
                  <TextField
                    label={t("import.amount")}
                    value={e.qty}
                    onChange={(v) => setLine(i, { qty: v })}
                    inputMode="decimal"
                    {...(e.qty ? {} : { hint: t("import.noAmountKeptAsANote") })}
                  />
                  <SelectField label={t("import.unit")} value={e.unit} onChange={(v) => setLine(i, { unit: v })} options={unitOptions()} />
                  <SelectField
                    label={t("import.priceList")}
                    value={e.choice}
                    onChange={(v) => setLine(i, { choice: v })}
                    options={options}
                  />
                </div>
                {e.choice === "new" ? (
                  <TextField label={t("import.newIngredientSName")} value={e.newName} onChange={(v) => setLine(i, { newName: v })} />
                ) : null}
              </fieldset>
            );
          })}
          {d.steps.length ? (
            <section className="fc-times">
              <h3 className="fc-h2">{t("import.timesOfTheSteps")}</h3>
              <p className="fc-muted">{t("import.timesHint")}</p>
              {d.steps.map((text, i) => (
                <div key={i} className="fc-stepcard">
                  <p className="fc-stepcard__n">{t("import.stepNumber", { n: i + 1 })}</p>
                  <p className="fc-stepcard__text">{text}</p>
                  <div className="fc-row">
                    <TextField
                      label={t("import.handsOnMinutes", { n: i + 1 })}
                      inputMode="numeric"
                      value={edit.hands[i] ?? ""}
                      onChange={(v) => onChange({ ...edit, hands: edit.hands.map((x, j) => (j === i ? v.replace(/\D/g, "") : x)) })}
                    />
                    <TextField
                      label={t("import.waitsMinutes", { n: i + 1 })}
                      hint={d.stepWaits?.[i] ? t("import.waitGuess", { phrase: d.stepWaits[i]!.phrase }) : undefined}
                      inputMode="numeric"
                      value={edit.waits[i] ?? ""}
                      onChange={(v) => onChange({ ...edit, waits: edit.waits.map((x, j) => (j === i ? v.replace(/\D/g, "") : x)) })}
                    />
                  </div>
                </div>
              ))}
            </section>
          ) : null}
        </>
      )}
    </details>
  );
}

/** An error next to the button that caused it, brought into view: on a long list the top of the page is off screen. */
/** The new ingredients with a tick or a cross for their nutrition: five to a block, the next block beside it, wrapping on a phone. */
function NutritionTable({
  names,
  filled,
  checked,
}: {
  names: string[];
  filled: { ingredient: string; from: string; database: string }[];
  checked: boolean;
}) {
  const blocks: string[][] = [];
  for (let i = 0; i < names.length; i += 5) blocks.push(names.slice(i, i + 5));
  return (
    <div className="fc-nutblocks">
      {blocks.map((block, bi) => (
        <table key={bi} className="fc-nuttable">
          <thead>
            <tr>
              <th scope="col">{t("import.ingredient")}</th>
              <th scope="col">{t("import.nutShort")}</th>
            </tr>
          </thead>
          <tbody>
            {block.map((name) => {
              const hit = checked ? filled.find((f) => f.ingredient === name) : undefined;
              const label = hit ? t("import.nutritionFrom", { from: hit.from, database: hit.database }) : t("import.noNutrition");
              return (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>
                    <span className={hit ? "fc-yes" : "fc-no"} role="img" aria-label={label} title={label} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function SeenError({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "center" });
  }, [message]);
  return (
    <div ref={ref}>
      <Notice tone="error" toast>
        {message}
      </Notice>
    </div>
  );
}

function MealieSettings({ current, onSaved }: { current?: Settings; onSaved: (s: Settings) => void }) {
  const [url, setUrl] = useState(current?.mealie.url ?? "");
  const [token, setToken] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setStatus(null);
    try {
      const s = await api<Settings>("/kitchen/import/settings", { method: "PUT", body: { mealie: { url, ...(token ? { token } : {}) } } });
      setToken("");
      const answer = await api<{ ok: boolean; version?: string; user?: string; error?: string }>("/kitchen/import/mealie/test", {
        method: "POST",
      });
      setStatus(
        answer.ok
          ? answer.user
            ? t("import.connectedToMealieAs", { version: answer.version ?? "", user: answer.user })
            : t("import.connectedToMealieAsYou", { version: answer.version ?? "" })
          : t("import.savedButTheConnectionFailed", { error: answer.error }),
      );
      onSaved(s);
    } catch (err) {
      setErrors({ [err instanceof ApiError && err.field ? err.field : "form"]: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} noValidate>
      {errors.form ? (
        <Notice tone="error" toast>
          {errors.form}
        </Notice>
      ) : null}
      {status ? <Notice toast>{status}</Notice> : null}
      <TextField
        label={t("import.mealieAddress")}
        value={url}
        onChange={setUrl}
        error={errors.url}
        hint={t("import.forExampleHttp1921681")}
      />
      <TextField
        label={t("import.apiToken")}
        type="password"
        value={token}
        onChange={setToken}
        error={errors.token}
        hint={current?.mealie.tokenSet ? t("import.savedTypeANewOneOnly") : t("import.createOneInMealieUnderYour")}
      />
      <Actions>
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy ? t("import.checking") : t("import.saveAndTest")}
        </Button>
      </Actions>
    </form>
  );
}
