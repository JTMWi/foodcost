import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import type { Nutrition } from "@foodcost/costing";
import { api, ApiError } from "../api.ts";

/** Nutrition lookups in USDA FoodData Central and Open Food Facts (the server asks them; the phone can't). */
interface Hit {
  source: "usda" | "off";
  id: string;
  name: string;
  brand: string;
  type: string;
  nutrition: Nutrition;
  note?: string;
}
interface Settings {
  usda: { enabled: boolean; keySet: boolean; usingDemoKey: boolean };
  off: { enabled: boolean };
  editable: boolean;
}
const DB_NAME = { usda: "USDA", off: "Open Food Facts" } as const;
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

/**
 * Search box for the ingredient form. It sits inside that form, so it is not
 * a form itself: Enter searches instead of saving the ingredient.
 */
export function NutritionLookup({
  initial,
  onPick,
  go,
}: {
  initial: string;
  onPick: (n: Nutrition, from: string) => void;
  go: (path: string) => void;
}) {
  // Follows the ingredient's name until the person types their own search.
  const [typed, setQ] = useState<string | null>(null);
  const q = typed ?? initial;
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  async function search() {
    if (q.trim().length < 2) return setProblems(["Type at least 2 letters."]);
    setBusy("search");
    setProblems([]);
    setHits(null);
    try {
      const r = await api<{ data: Hit[]; errors: { source: "usda" | "off"; error: string }[] }>(
        `/kitchen/nutrition/search?q=${encodeURIComponent(q.trim())}`,
      );
      setHits(r.data);
      setProblems(r.errors.map((e) => `${DB_NAME[e.source]}: ${e.error}`));
    } catch (e) {
      setProblems([errorText(e)]);
    } finally {
      setBusy(null);
    }
  }

  async function use(h: Hit) {
    setBusy(h.id);
    let extra: Partial<Nutrition> = {};
    if (h.source === "usda") {
      try {
        const d = await api<{ gramsPerMl: number | null; gramsPerPiece: number | null }>(
          `/kitchen/nutrition/detail?source=usda&id=${encodeURIComponent(h.id)}`,
        );
        extra = { ...(d.gramsPerMl ? { gramsPerMl: d.gramsPerMl } : {}), ...(d.gramsPerPiece ? { gramsPerPiece: d.gramsPerPiece } : {}) };
      } catch {
        /* the values per 100 g are enough */
      }
    }
    setBusy(null);
    onPick({ ...h.nutrition, ...extra, source: { name: h.name, database: h.source, id: h.id } }, `${h.name} (${DB_NAME[h.source]})`);
    setHits(null);
  }

  return (
    <div className="fc-lookup">
      <div className="fc-field">
        <label htmlFor="nutrition-q">Look up in USDA and Open Food Facts</label>
        <input
          id="nutrition-q"
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
        />
      </div>
      <Button variant="secondary" onClick={() => void search()} disabled={busy != null}>
        {busy === "search" ? "Looking up…" : "Look up"}
      </Button>
      {problems.map((p) => (
        <Notice key={p} tone="error">
          {p}
        </Notice>
      ))}
      {hits && !hits.length && !problems.length ? (
        <p className="fc-muted">Nothing found. Try a shorter or more general name, like "flour" instead of "organic spelt flour".</p>
      ) : null}
      {hits?.length ? (
        <ul className="fc-lookup__hits">
          {hits.map((h) => (
            <li key={`${h.source}:${h.id}`}>
              <div>
                <strong>{h.name}</strong>
                <span className="fc-muted">
                  {[
                    h.brand,
                    DB_NAME[h.source],
                    h.nutrition.energyKcal != null ? `${Math.round(h.nutrition.energyKcal)} kcal per 100 g` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {h.note ? <span className="fc-muted">{h.note}</span> : null}
              </div>
              <button type="button" className="fc-photos__btn" onClick={() => void use(h)} disabled={busy != null}>
                {busy === h.id ? "Reading…" : "Use this"}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="fc-muted">
        <a
          href="#prices/nutrition"
          onClick={(e) => {
            e.preventDefault();
            go("prices/nutrition");
          }}
        >
          Lookup settings
        </a>
      </p>
    </div>
  );
}

/** Which databases to ask, and the USDA key (stored sealed; never shown again). */
export function NutritionSettingsForm({ go }: { go: (path: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [usda, setUsda] = useState<"on" | "off">("on");
  const [off, setOff] = useState<"on" | "off">("on");
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (x: Settings) => {
    setS(x);
    setUsda(x.usda.enabled ? "on" : "off");
    setOff(x.off.enabled ? "on" : "off");
  };
  useEffect(() => {
    api<Settings>("/kitchen/nutrition/settings").then(show, (e) => setErrors({ form: errorText(e) }));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setStatus(null);
    try {
      const x = await api<Settings>("/kitchen/nutrition/settings", {
        method: "PUT",
        body: { usda: { enabled: usda === "on", ...(key ? { key } : {}) }, off: { enabled: off === "on" } },
      });
      setKey("");
      show(x);
      setStatus("Saved.");
    } catch (err) {
      setErrors({ [err instanceof ApiError && err.field ? err.field : "form"]: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  async function test(source: "usda" | "off") {
    setBusy(true);
    setStatus(null);
    setErrors({});
    try {
      const t = await api<{ ok: boolean; ms: number; note?: string; error?: string }>("/kitchen/nutrition/test", {
        method: "POST",
        body: { source, ...(source === "usda" && key ? { key } : {}) },
      });
      setStatus(
        t.ok ? `${DB_NAME[source]} answered in ${t.ms} ms.${t.note ? ` ${t.note}` : ""}` : `${DB_NAME[source]} didn't work: ${t.error}`,
      );
    } catch (err) {
      setErrors({ form: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  const onOff = [
    { value: "on" as const, label: "Use it" },
    { value: "off" as const, label: "Don't use it" },
  ];
  return (
    <>
      <ScreenHeader kicker="Price list" title="Nutrition lookups" />
      <Body>
        <p className="fc-lead">
          Looking up an ingredient fills in its nutrition per 100 g from USDA FoodData Central (plain foods) or Open Food Facts (packaged
          products). Check the numbers against the pack when you have it.
        </p>
        {!s ? (
          errors.form ? (
            <Notice tone="error">{errors.form}</Notice>
          ) : (
            <p>Loading…</p>
          )
        ) : (
          <form onSubmit={save} noValidate>
            {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
            {status ? <Notice>{status}</Notice> : null}
            <SelectField label="USDA FoodData Central" value={usda} onChange={setUsda} options={onOff} />
            {s.editable ? (
              <TextField
                label="USDA API key (optional)"
                type="password"
                value={key}
                onChange={setKey}
                error={errors["usda.key"]}
                hint={
                  s.usda.keySet
                    ? "A key is saved. Type a new one only to replace it."
                    : "Without one, a shared demo key allows about 30 searches an hour. A free key comes from api.data.gov."
                }
              />
            ) : null}
            <SelectField label="Open Food Facts" value={off} onChange={setOff} options={onOff} />
            <Actions>
              {s.editable ? (
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving…" : "Save"}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => void test("usda")} disabled={busy}>
                Test USDA
              </Button>
              <Button variant="secondary" onClick={() => void test("off")} disabled={busy}>
                Test Open Food Facts
              </Button>
              <Button variant="secondary" onClick={() => go("prices")}>
                Back to prices
              </Button>
            </Actions>
            {s.editable ? null : <p className="fc-muted">Only owners and admins can change these settings.</p>}
          </form>
        )}
      </Body>
    </>
  );
}
