import { t } from "./texts";

/** The 14 allergens in the person's language, for what a guest reads on a menu screen. Called when a screen is drawn. */
export const ALLERGEN = (): Record<string, string> => ({
  gluten: t("menuDisplay.allergen.gluten"),
  crustaceans: t("menuDisplay.allergen.crustaceans"),
  eggs: t("menuDisplay.allergen.eggs"),
  fish: t("menuDisplay.allergen.fish"),
  peanuts: t("menuDisplay.allergen.peanuts"),
  soy: t("menuDisplay.allergen.soy"),
  milk: t("menuDisplay.allergen.milk"),
  nuts: t("menuDisplay.allergen.nuts"),
  celery: t("menuDisplay.allergen.celery"),
  mustard: t("menuDisplay.allergen.mustard"),
  sesame: t("menuDisplay.allergen.sesame"),
  sulphites: t("menuDisplay.allergen.sulphites"),
  lupin: t("menuDisplay.allergen.lupin"),
  molluscs: t("menuDisplay.allergen.molluscs"),
});
export const allergenNames = (list: string[]): string => list.map((n) => ALLERGEN()[n] ?? n).join(", ");
