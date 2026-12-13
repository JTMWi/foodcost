import { useEffect, useState } from "react";
import { Button, SelectField, textsOf } from "@foodcost/ui";
import { api } from "./api.ts";
import en from "./locales/en/personal.json";

const t = textsOf("web", en);

/** What a person chose for themselves (GET/PUT /kitchen/person-settings, ADR 0028). */
export interface PersonSettings {
  /** Whether the choice is offered: only while the business has the allergen display on. */
  canChoose: boolean;
  /** What this person chose; null when they have not. */
  showNutrition: boolean | null;
  /** What to draw now: the choice, else what suits the role. */
  effective: boolean;
}

/** Until the server answers (or when it can't): nutrition is shown and nothing is offered, as before. */
const UNCHANGED: PersonSettings = { canChoose: false, showNutrition: null, effective: true };

export function usePersonSettings(): { settings: PersonSettings; choose: (v: boolean | null) => Promise<void>; error: string | null } {
  const [settings, setSettings] = useState<PersonSettings>(UNCHANGED);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api<PersonSettings>("/kitchen/person-settings").then(
      (s) => live && setSettings(s),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  async function choose(v: boolean | null) {
    setError(null);
    try {
      setSettings(await api<PersonSettings>("/kitchen/person-settings", { method: "PUT", body: { showNutrition: v } }));
    } catch (e) {
      setError(e instanceof Error ? e.message : t("personal.couldnTSaveTryAgain"));
    }
  }
  return { settings, choose, error };
}

/** One tap on a recipe or dish to show or hide nutrition for oneself. Allergens are never part of it. */
export function NutritionToggle({ settings, choose }: { settings: PersonSettings; choose: (v: boolean | null) => Promise<void> }) {
  if (!settings.canChoose) return null;
  return (
    <Button variant="secondary" onClick={() => void choose(!settings.effective)}>
      {settings.effective ? t("personal.hideNutrition") : t("personal.showNutrition")}
    </Button>
  );
}

/** The same choice among the personal settings (the last tab): the role's usual, always show, or never show. */
export function NutritionChoice() {
  const { settings, choose, error } = usePersonSettings();
  if (!settings.canChoose) return null;
  const value = settings.showNutrition === null ? "usual" : settings.showNutrition ? "show" : "hide";
  return (
    <>
      <h2 className="fc-h2">{t("personal.onRecipes")}</h2>
      <SelectField
        label={t("personal.nutrition")}
        value={value}
        onChange={(v) => void choose(v === "usual" ? null : v === "show")}
        error={error ?? undefined}
        options={[
          { value: "usual", label: t("personal.usual") },
          { value: "show", label: t("personal.show") },
          { value: "hide", label: t("personal.hide") },
        ]}
      />
      <p className="fc-line__sub">{t("personal.hint")}</p>
    </>
  );
}
