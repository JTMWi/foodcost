import { t } from "./texts";

/*
 * The names the apps start with: the 14 allergens, the waste reasons, the two departments of a task. They are stored and sent in English
 * (a reason is matched by its words in the stock code; an id is an id), and only what a person reads is translated here. A name a business
 * typed itself, or changed, matches nothing below and is shown as it is.
 */
const ALLERGENS: Record<string, () => string> = {
  gluten: () => t("names.allergen.gluten"),
  crustaceans: () => t("names.allergen.crustaceans"),
  eggs: () => t("names.allergen.eggs"),
  fish: () => t("names.allergen.fish"),
  peanuts: () => t("names.allergen.peanuts"),
  soy: () => t("names.allergen.soy"),
  milk: () => t("names.allergen.milk"),
  nuts: () => t("names.allergen.nuts"),
  celery: () => t("names.allergen.celery"),
  mustard: () => t("names.allergen.mustard"),
  sesame: () => t("names.allergen.sesame"),
  sulphites: () => t("names.allergen.sulphites"),
  lupin: () => t("names.allergen.lupin"),
  molluscs: () => t("names.allergen.molluscs"),
};
/** An allergen (EU 14) by its key, in this language. */
export const allergenName = (key: string, english: string): string => ALLERGENS[key]?.() ?? english;

const WASTE: Record<string, () => string> = {
  Expired: () => t("names.waste.expired"),
  Spoiled: () => t("names.waste.spoiled"),
  "Dropped or broken": () => t("names.waste.dropped"),
  "Staff meal": () => t("names.waste.staffMeal"),
  "Sent back by a guest": () => t("names.waste.sentBack"),
  Other: () => t("names.waste.other"),
};
/** A waste reason as a person reads it; the stored words stay English. */
export const wasteName = (reason: string): string => WASTE[reason]?.() ?? reason;

/** A task department: the two a business starts with are translated while they still have their first names. */
export function departmentName(d: { id: string; name: string }): string {
  if (d.id === "foh" && d.name === "Front of house") return t("names.department.foh");
  if (d.id === "boh" && d.name === "Back of house") return t("names.department.boh");
  return d.name;
}
