import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import type { Nutrition } from "@foodcost/costing";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/nutrition.json";

const t = textsOf("web", en);

/** Nutrition lookups in the lists built into the app, USDA FoodData Central and Open Food Facts (the server asks them; the phone can't). */
interface Hit {
  /** "usda", "off", or a built-in list of another publisher, which then names itself in `sourceName`. */
  source: string;
  sourceName?: string;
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
  lists: BuiltInList[];
  editable: boolean;
}
/** A food list that ships with the app: its name, the publisher's credit and licence, and whether this business uses it. */
interface BuiltInList {
  key: string;
  name: string;
  credit: string;
  licence: string;
  url: string;
  published: string;
  foods: number;
  follows: "usda" | null;
  enabled: boolean;
}
const DB_NAME = () => ({ usda: "USDA", off: t("nutrition.openFoodFacts") }) as const;
const nameOf = (h: Hit) => h.sourceName ?? (h.source === "off" ? DB_NAME().off : DB_NAME().usda);
const errorText = (e: unknown) => (e instanceof Error ? e.message : t("nutrition.somethingWentWrong"));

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
    if (q.trim().length < 2) return setProblems([t("nutrition.typeAtLeast2Letters")]);
    setBusy("search");
    setProblems([]);
    setHits(null);
    try {
      const r = await api<{ data: Hit[]; errors: { source: "usda" | "off"; error: string }[] }>(
        `/kitchen/nutrition/search?q=${encodeURIComponent(q.trim())}`,
      );
      setHits(r.data);
      setProblems(r.errors.map((e) => `${DB_NAME()[e.source]}: ${e.error}`));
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
    // A built-in list of another publisher is saved under its own name, which is also its credit on the ingredient.
    onPick(
      { ...h.nutrition, ...extra, source: { name: h.name, database: h.sourceName ?? h.source, id: h.id } },
      `${h.name} (${nameOf(h)})`,
    );
    setHits(null);
  }

  return (
    <div className="fc-lookup">
      <div className="fc-field">
        <label htmlFor="nutrition-q">{t("nutrition.lookUpInUsdaAndOpen")}</label>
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
        {busy === "search" ? t("nutrition.lookingUp") : t("nutrition.lookUp")}
      </Button>
      {problems.map((p) => (
        <Notice key={p} tone="error">
          {p}
        </Notice>
      ))}
      {hits && !hits.length && !problems.length ? <p className="fc-muted">{t("nutrition.nothingFoundTryAShorterOr")}</p> : null}
      {hits?.length ? (
        <ul className="fc-lookup__hits">
          {hits.map((h) => (
            <li key={`${h.source}:${h.id}`}>
              <div>
                <strong>{h.name}</strong>
                <span className="fc-muted">
                  {[
                    h.brand,
                    nameOf(h),
                    h.nutrition.energyKcal != null ? t("nutrition.kcalPer100G", { energyKcal: Math.round(h.nutrition.energyKcal) }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {h.note ? <span className="fc-muted">{h.note}</span> : null}
              </div>
              <button type="button" className="fc-photos__btn" onClick={() => void use(h)} disabled={busy != null}>
                {busy === h.id ? t("nutrition.reading") : t("nutrition.useThis")}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="fc-muted">
        <a
          className="fc-taplink"
          href="#prices/nutrition"
          onClick={(e) => {
            e.preventDefault();
            go("prices/nutrition");
          }}
        >
          {t("nutrition.lookupSettings")}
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
  const [lists, setLists] = useState<Record<string, "on" | "off">>({});
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const show = (x: Settings) => {
    setS(x);
    setUsda(x.usda.enabled ? "on" : "off");
    setOff(x.off.enabled ? "on" : "off");
    setLists(Object.fromEntries(x.lists.filter((l) => !l.follows).map((l) => [l.key, l.enabled ? "on" : "off"])));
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
        body: {
          usda: { enabled: usda === "on", ...(key ? { key } : {}) },
          off: { enabled: off === "on" },
          lists: Object.fromEntries(Object.entries(lists).map(([k, v]) => [k, v === "on"])),
        },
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
      const answer = await api<{ ok: boolean; ms: number; note?: string; error?: string }>("/kitchen/nutrition/test", {
        method: "POST",
        body: { source, ...(source === "usda" && key ? { key } : {}) },
      });
      setStatus(
        answer.ok
          ? t("nutrition.answeredInMs", { DBNAME: DB_NAME()[source], ms: answer.ms, value: answer.note ? ` ${answer.note}` : "" })
          : t("nutrition.didnTWork", { DBNAME: DB_NAME()[source], error: answer.error }),
      );
    } catch (err) {
      setErrors({ form: errorText(err) });
    } finally {
      setBusy(false);
    }
  }

  const onOff = [
    { value: "on" as const, label: t("nutrition.useIt") },
    { value: "off" as const, label: t("nutrition.donTUseIt") },
  ];
  return (
    <>
      <ScreenHeader kicker={t("nutrition.priceList")} title={t("nutrition.nutritionLookups")} />
      <Body>
        <p className="fc-lead">{t("nutrition.lookingUpAnIngredientFillsIn")}</p>
        {!s ? (
          errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : (
            <p>{t("nutrition.loading")}</p>
          )
        ) : (
          <form onSubmit={save} noValidate>
            {errors.form ? (
              <Notice tone="error" toast>
                {errors.form}
              </Notice>
            ) : null}
            {status ? <Notice toast>{status}</Notice> : null}
            <SelectField label={t("nutrition.usdaFooddataCentral")} value={usda} onChange={setUsda} options={onOff} />
            {s.editable ? (
              <TextField
                label={t("nutrition.usdaApiKeyOptional")}
                type="password"
                value={key}
                onChange={setKey}
                error={errors["usda.key"]}
                hint={s.usda.keySet ? t("nutrition.aKeyIsSavedTypeA") : t("nutrition.withoutOneASharedDemoKey")}
              />
            ) : null}
            <SelectField label={t("nutrition.openFoodFacts")} value={off} onChange={setOff} options={onOff} />
            {s.lists.length ? (
              <>
                <h2 className="fc-h2">{t("nutrition.builtInLists")}</h2>
                <p className="fc-muted">{t("nutrition.builtInListsLead")}</p>
                {s.lists.map((l) => (
                  <div key={l.key}>
                    {l.follows ? (
                      <p>
                        <strong>{l.name}</strong>
                        <br />
                        <span className="fc-muted">{t("nutrition.usedWithUsda")}</span>
                      </p>
                    ) : (
                      <SelectField
                        label={l.name}
                        value={lists[l.key] ?? "on"}
                        onChange={(v) => setLists((x) => ({ ...x, [l.key]: v }))}
                        options={onOff}
                      />
                    )}
                    <p className="fc-muted">
                      {t("nutrition.listCredit", { credit: l.credit, licence: l.licence, published: l.published, count: l.foods })}{" "}
                      <a href={l.url} target="_blank" rel="noreferrer" aria-label={t("nutrition.publisherOf", { name: l.name })}>
                        {t("nutrition.publisher")}
                      </a>
                    </p>
                  </div>
                ))}
              </>
            ) : null}
            <Actions>
              {s.editable ? (
                <Button type="submit" disabled={busy}>
                  {busy ? t("nutrition.saving") : t("nutrition.save")}
                </Button>
              ) : null}
              <Button variant="secondary" onClick={() => void test("usda")} disabled={busy}>
                {t("nutrition.testUsda")}
              </Button>
              <Button variant="secondary" onClick={() => void test("off")} disabled={busy}>
                {t("nutrition.testOpenFoodFacts")}
              </Button>
              <Button variant="secondary" onClick={() => go("prices")}>
                {t("nutrition.backToPrices")}
              </Button>
            </Actions>
            {s.editable ? null : <p className="fc-muted">{t("nutrition.onlyOwnersAndAdminsCanChange")}</p>}
          </form>
        )}
      </Body>
    </>
  );
}
