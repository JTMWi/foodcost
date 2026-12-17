import { useState } from "react";
import { ALLERGEN_NAMES, type Allergen, type Diet } from "@foodcost/costing";
import { allergenName, Actions, Button, Notice, textsOf, dateLocale } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/allergenSuggestions.json";

const t = textsOf("web", en);

export interface Suggestion {
  code: string;
  label: string;
  found: boolean;
  name: string | null;
  contains: Allergen[];
  mayContain: Allergen[];
  diet: Diet[];
  listed: boolean;
  fetchedAt: number;
  stale?: boolean;
}

/** What Open Food Facts lists for this ingredient's barcodes: a suggestion to look at, never saved by itself (ADR 0028). */
export function Suggestions({ id, use }: { id: string; use: (s: Suggestion) => void }) {
  const [out, setOut] = useState<{ hasBarcode: boolean; suggestions: Suggestion[]; errors: { code: string; error: string }[] } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const names = (list: Allergen[]) => list.map((k) => allergenName(k, ALLERGEN_NAMES[k])).join(", ");
  async function look(refresh: boolean) {
    setBusy(true);
    setError(null);
    try {
      setOut(await api(`/kitchen/ingredients/${id}/allergen-suggestions${refresh ? "?refresh=1" : ""}`));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Actions>
        <Button variant="secondary" disabled={busy} onClick={() => void look(out !== null)}>
          {busy ? t("allergenSuggestions.lookingUp") : out ? t("allergenSuggestions.lookAgain") : t("allergenSuggestions.lookUpAllergens")}
        </Button>
      </Actions>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {out && !out.hasBarcode ? <p className="fc-line__sub">{t("allergenSuggestions.noBarcodeToLookUp")}</p> : null}
      {out?.errors.map((e) => (
        <Notice key={e.code} tone="error">
          {t("allergenSuggestions.couldNotAsk", { code: e.code, error: e.error })}
        </Notice>
      ))}
      {out?.suggestions.map((s) => (
        <div key={s.code} className="fc-suggestion">
          <p className="fc-line__label">{s.name ? `${s.label}: ${s.name}` : s.label}</p>
          {!s.found ? (
            <p>{t("allergenSuggestions.notFoundThere")}</p>
          ) : s.listed ? (
            <>
              <p>
                {t("allergenSuggestions.listsThere", {
                  contains: s.contains.length ? names(s.contains) : t("allergenSuggestions.nothingElse"),
                })}
                {s.mayContain.length ? ` ${t("allergenSuggestions.tracesThere", { list: names(s.mayContain) })}` : ""}
              </p>
              <Actions>
                <Button variant="secondary" onClick={() => use(s)}>
                  {t("allergenSuggestions.useThisList")}
                </Button>
              </Actions>
            </>
          ) : (
            <p>{t("allergenSuggestions.nothingListedThere")}</p>
          )}
          {s.stale ? (
            <p className="fc-line__sub">
              {t("allergenSuggestions.oldAnswer", { day: new Date(s.fetchedAt).toLocaleDateString(dateLocale()) })}
            </p>
          ) : null}
        </div>
      ))}
      {out && out.suggestions.length ? <p className="fc-line__sub">{t("allergenSuggestions.fromOpenFoodFacts")}</p> : null}
    </>
  );
}
