import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { imageUrl } from "./Photos.tsx";
import { parseNumber, qty, UNITS } from "../format.ts";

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
}

const choiceOf = (l: DraftLine) => (l.use ? `${l.use.kind}:${l.use.id}` : "new");
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/** Import recipes from web pages or Mealie: read, check every line, then save. */
export function ImportScreen({ go }: { go: (path: string) => void }) {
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
  const [result, setResult] = useState<{
    recipes: { id: string; name: string }[];
    newIngredients: string[];
    batchId: string;
    nutritionFilled?: { ingredient: string; from: string; database: string }[];
    nutritionMissing?: string[];
  } | null>(null);
  const [autoNutrition, setAutoNutrition] = useState<"yes" | "no">("yes");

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
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ drafts: Draft[]; errors: { ref: string; error: string }[] }>("/kitchen/import/preview", {
        method: "POST",
        body: { urls: urls.split(/\s+/).filter(Boolean), mealie: picked },
      });
      setReadErrors(r.errors);
      setEdits(
        r.drafts.map((d) => ({
          draft: d,
          name: d.name,
          servings: d.servings ? String(d.servings) : "",
          skip: !!d.alreadyImported,
          image: d.image ?? null,
          lines: d.lines.map((l) => ({ qty: l.qty ? String(l.qty) : "", unit: l.unit, choice: choiceOf(l), newName: l.newName })),
        })),
      );
      setStep("check");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const chosen = edits.filter((x) => !x.skip);
    for (const x of chosen) {
      const s = parseNumber(x.servings);
      if (!x.name.trim()) return setError("Every recipe needs a name.");
      if (s == null || s <= 0) return setError(`Enter how many servings "${x.name}" makes.`);
    }
    setBusy(true);
    setError(null);
    try {
      const drafts = chosen.map((x) => ({
        source: x.draft.source,
        name: x.name,
        servings: parseNumber(x.servings),
        steps: x.draft.steps,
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
      setResult(await api("/kitchen/import/commit", { method: "POST", body: { drafts, autoNutrition: autoNutrition === "yes" } }));
      setStep("done");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : errorText(err));
    } finally {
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
        <ScreenHeader kicker="Recipes" title="Imported" />
        <Body>
          <Notice>
            Saved {result.recipes.length} {result.recipes.length === 1 ? "recipe" : "recipes"}.
            {result.newIngredients.length
              ? ` Added to the price list without a price: ${result.newIngredients.join(", ")}. Add their prices and check their allergens on the Prices tab.`
              : ""}
            {result.nutritionFilled?.length
              ? ` Nutrition filled in for ${result.nutritionFilled.map((f) => `${f.ingredient} (from ${f.from}, ${f.database})`).join(", ")}: check it.`
              : ""}
            {result.nutritionMissing?.length ? ` No nutrition found for ${result.nutritionMissing.join(", ")}.` : ""}
          </Notice>
          {result.recipes.map((r) => (
            <Line key={r.id} label={<a href={`#recipes/${r.id}`}>{r.name}</a>} value="" />
          ))}
          <Actions>
            <Button onClick={() => go("recipes")}>Back to recipes</Button>
            <Button variant="secondary" disabled={busy} onClick={() => void undo()}>
              Undo this import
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
        <ScreenHeader kicker="Import" title="Check before saving" />
        <Body>
          {error ? <Notice tone="error">{error}</Notice> : null}
          {readErrors.map((x) => (
            <Notice key={x.ref} tone="error">
              Couldn't read {x.ref}: {x.error}
            </Notice>
          ))}
          {edits.length === 0 ? <p>Nothing could be read. Go back and try other addresses.</p> : null}
          {edits.map((x, di) => (
            <DraftEditor
              key={di}
              edit={x}
              ingredients={ingredients}
              onChange={(next) => setEdits((all) => all.map((y, i) => (i === di ? next : y)))}
            />
          ))}
          {count ? (
            <SelectField
              label="Nutrition for new ingredients"
              value={autoNutrition}
              onChange={setAutoNutrition}
              options={[
                { value: "yes", label: "Look it up in USDA and Open Food Facts" },
                { value: "no", label: "Leave it empty" },
              ]}
            />
          ) : null}
          {count && autoNutrition === "yes" ? (
            <p className="fc-muted">Only for ingredients this import adds. You can check every value on the Prices tab.</p>
          ) : null}
          <Actions>
            {count ? (
              <Button disabled={busy} onClick={() => void save()}>
                {busy ? "Saving…" : `Save ${count} ${count === 1 ? "recipe" : "recipes"}`}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => setStep("pick")}>
              Back
            </Button>
          </Actions>
        </Body>
      </>
    );
  }

  const shown = (mealie ?? []).filter((m) => !filter.trim() || m.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <>
      <ScreenHeader kicker="Recipes" title="Import recipes" />
      <Body>
        <div>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <div className="fc-field fc-gap">
            <label htmlFor="urls">Web addresses of recipe pages, one per line</label>
            <textarea id="urls" rows={4} value={urls} onChange={(e) => setUrls(e.target.value)} placeholder="https://" />
          </div>
          <h2 className="fc-h2">From Mealie</h2>
          {settings?.mealie.configured ? (
            mealie ? (
              <>
                <TextField label="Find a recipe" type="search" value={filter} onChange={setFilter} />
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
                          {m.imported ? <span className="fc-block fc-muted">Imported before</span> : null}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {picked.length > 25 ? <Notice tone="error">Pick at most 25 at a time.</Notice> : null}
              </>
            ) : (
              <Actions>
                <Button variant="secondary" disabled={busy} onClick={() => void loadMealie()}>
                  Show my Mealie recipes
                </Button>
              </Actions>
            )
          ) : settings ? (
            settings.editable ? (
              <MealieSettings onSaved={setSettings} />
            ) : (
              <p>Ask an admin to connect your Mealie server.</p>
            )
          ) : null}
          <Actions>
            <Button onClick={() => void read()} disabled={busy || (!urls.trim() && picked.length === 0) || picked.length > 25}>
              {busy ? "Reading…" : "Read recipes"}
            </Button>
            <Button variant="secondary" onClick={() => go("recipes")}>
              Cancel
            </Button>
          </Actions>
        </div>
        {settings?.mealie.configured && settings.editable ? (
          <details className="fc-details">
            <summary>Mealie connection</summary>
            <MealieSettings current={settings} onSaved={setSettings} />
          </details>
        ) : null}
      </Body>
    </>
  );
}

function DraftEditor({ edit, ingredients, onChange }: { edit: Edit; ingredients: Named[]; onChange: (e: Edit) => void }) {
  const d = edit.draft;
  const others = useMemo(() => [...ingredients].sort((a, b) => a.name.localeCompare(b.name)), [ingredients]);
  const setLine = (i: number, patch: Partial<Edit["lines"][number]>) =>
    onChange({ ...edit, lines: edit.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  return (
    <section className="fc-draft">
      <h2 className="fc-h2">{edit.name || "Recipe"}</h2>
      {d.alreadyImported ? <Notice>Already imported as "{d.alreadyImported}". It is left out unless you include it.</Notice> : null}
      <SelectField
        label="Include"
        value={edit.skip ? "no" : "yes"}
        onChange={(v) => onChange({ ...edit, skip: v === "no" })}
        options={[
          { value: "yes", label: "Import this recipe" },
          { value: "no", label: "Leave it out" },
        ]}
      />
      {edit.skip ? null : (
        <>
          <div className="fc-row">
            <TextField label="Name" value={edit.name} onChange={(v) => onChange({ ...edit, name: v })} />
            <TextField
              label="Servings"
              value={edit.servings}
              onChange={(v) => onChange({ ...edit, servings: v })}
              inputMode="decimal"
              {...(d.servings ? {} : { hint: "The source didn't say" })}
            />
          </div>
          {d.lines.map((l, i) => {
            const e = edit.lines[i]!;
            const seen = new Set(l.candidates.map((c) => `${c.kind}:${c.id}`));
            const options = [
              { value: "new", label: `New ingredient: ${e.newName || l.from || "unnamed"}` },
              ...l.candidates.map((c) => ({ value: `${c.kind}:${c.id}`, label: `${c.name}${c.kind === "group" ? " (group)" : ""}` })),
              ...others.filter((o) => !seen.has(`ingredient:${o.id}`)).map((o) => ({ value: `ingredient:${o.id}`, label: o.name })),
            ];
            return (
              <fieldset key={i} className="fc-lineedit">
                <legend>
                  {l.text}
                  {l.approx ? " (roughly)" : ""}
                </legend>
                <div className="fc-row">
                  <TextField
                    label="Amount"
                    value={e.qty}
                    onChange={(v) => setLine(i, { qty: v })}
                    inputMode="decimal"
                    {...(e.qty ? {} : { hint: "No amount: kept as a note" })}
                  />
                  <SelectField
                    label="Unit"
                    value={e.unit}
                    onChange={(v) => setLine(i, { unit: v })}
                    options={UNITS.map((u) => ({ value: u, label: u }))}
                  />
                </div>
                <SelectField label="Price list" value={e.choice} onChange={(v) => setLine(i, { choice: v })} options={options} />
                {e.choice === "new" ? (
                  <TextField label="New ingredient's name" value={e.newName} onChange={(v) => setLine(i, { newName: v })} />
                ) : null}
              </fieldset>
            );
          })}
          {d.images?.length ? (
            <fieldset className="fc-pickphoto">
              <legend>Photo{d.images.length > 1 && !edit.image ? ": pick one" : ""}</legend>
              {d.images.map((im, k) => (
                <label key={im.id} className="fc-pickphoto__option">
                  <input
                    type="radio"
                    name={`photo-${d.source.ref}`}
                    checked={edit.image === im.id}
                    onChange={() => onChange({ ...edit, image: im.id })}
                  />
                  <img src={imageUrl(im.id)} alt={`Picture ${k + 1} from ${im.from}`} loading="lazy" />
                </label>
              ))}
              <label className="fc-pickphoto__option fc-pickphoto__none">
                <input
                  type="radio"
                  name={`photo-${d.source.ref}`}
                  checked={!edit.image}
                  onChange={() => onChange({ ...edit, image: null })}
                />
                No photo
              </label>
            </fieldset>
          ) : null}
          {d.steps.length ? (
            <p className="fc-lead">
              {d.steps.length} {d.steps.length === 1 ? "step" : "steps"} in the method
              {d.nutrition ? ", and the nutrition the source states" : ""}.
            </p>
          ) : null}
        </>
      )}
    </section>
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
      const t = await api<{ ok: boolean; version?: string; user?: string; error?: string }>("/kitchen/import/mealie/test", {
        method: "POST",
      });
      setStatus(t.ok ? `Connected to Mealie ${t.version ?? ""} as ${t.user || "you"}.` : `Saved, but the connection failed: ${t.error}`);
      onSaved(s);
    } catch (err) {
      setErrors({ [err instanceof ApiError && err.field ? err.field : "form"]: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} noValidate>
      {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
      {status ? <Notice>{status}</Notice> : null}
      <TextField label="Mealie address" value={url} onChange={setUrl} error={errors.url} hint="For example http://192.168.1.9:9925" />
      <TextField
        label="API token"
        type="password"
        value={token}
        onChange={setToken}
        error={errors.token}
        hint={
          current?.mealie.tokenSet ? "Saved. Type a new one only to replace it." : "Create one in Mealie under your profile, API Tokens"
        }
      />
      <Actions>
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy ? "Checking…" : "Save and test"}
        </Button>
      </Actions>
    </form>
  );
}
