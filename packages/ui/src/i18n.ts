import i18next from "i18next";

/*
 * The words on the screens. Every piece of text an app shows comes from a catalogue: one JSON file per
 * language (`locales/en.json`), a flat list of key and text. English is in the first script, so text is there
 * before anything is drawn; another language is fetched before the first screen (`startLanguage`).
 *
 * The language is chosen once, when the app opens. Changing it opens the app again (`chooseLanguage`): no
 * screen has to listen for a change, and `t` is an ordinary function.
 *
 * Text is asked for when a screen is drawn, never when a file is loaded: a `t(...)` outside a function would
 * freeze the English text before the chosen language is in (ESLint refuses it).
 */
export type Catalogue = Record<string, string>;
/** A catalogue's keys as `t` takes them: "x_one" and "x_other" are asked for as "x" with a count. */
export type KeyOf<C> = keyof C extends infer K
  ? K extends `${infer Base}_${"zero" | "one" | "two" | "few" | "many" | "other"}`
    ? Base
    : K
  : never;
export type Values = Record<string, string | number | null | undefined>;

export const FALLBACK = "en";
const CHOICE = "foodcost.language";

const texts = i18next.createInstance();
void texts.init({
  lng: FALLBACK,
  fallbackLng: FALLBACK,
  resources: {},
  // Ready as soon as this file is loaded: no waiting, no flash of keys.
  initAsync: false,
  // Keys are whole names ("recipes.save" is one key, not "save" inside "recipes").
  keySeparator: false,
  nsSeparator: false,
  // React escapes what it draws; escaping here too would show "&amp;".
  interpolation: { escapeValue: false },
  returnNull: false,
});

/** Puts a catalogue in. `part` keeps each app's and the shared components' keys apart. */
export function addTexts(part: string, language: string, catalogue: Catalogue): void {
  texts.addResourceBundle(language, part, catalogue, true, true);
}

/** The `t` of one part, with its keys checked against the English catalogue. */
export function textsOf<C extends Catalogue>(part: string, english: C): (key: KeyOf<C>, values?: Values) => string {
  addTexts(part, FALLBACK, english);
  const fixed = texts.getFixedT(null, part);
  return (key, values) => fixed(key as string, values ?? {});
}

/** The language the screens are in now ("en", "nl", ...). */
export const language = (): string => texts.language;

/** What this person chose on this device, if anything. */
function chosen(): string | null {
  try {
    return localStorage.getItem(CHOICE);
  } catch {
    return null;
  }
}

/** The first of: this device's choice, the browser's languages, English; only from languages we have. */
export function pickLanguage(available: readonly string[], wanted: readonly string[] = navigator.languages ?? []): string {
  for (const want of [chosen(), ...wanted]) {
    if (!want) continue;
    const exact = available.find((a) => a.toLowerCase() === want.toLowerCase());
    if (exact) return exact;
    const base = available.find((a) => a.toLowerCase() === want.toLowerCase().split("-")[0]);
    if (base) return base;
  }
  return FALLBACK;
}

/** One catalogue file of another language, fetched only when that language is chosen. */
export type TextFiles = Record<string, () => Promise<unknown>>;
const languageOf = (path: string) => /locales\/([^/]+)\//.exec(path)?.[1];
/** The shared components' words in other languages: add `./locales/<language>/*.json` here with a new language. */
const OWN: Record<string, () => Promise<{ default: Catalogue }>> = {
  nl: () => import("./locales/nl.json"),
};

/**
 * Call before the first screen is drawn. `files` are the app's catalogue files besides English, by path
 * (`import.meta.glob("./locales/*\/*.json", { import: "default" })`): a new language is a new folder, nothing
 * else. Only the chosen language is fetched. A language that can't be fetched leaves the app in English; a
 * text a language doesn't have yet is shown in English.
 */
export async function startLanguage(part: string, files: TextFiles): Promise<void> {
  const mine = (lang: string) => Object.keys(files).filter((path) => languageOf(path) === lang);
  const others = [...new Set(Object.keys(files).map(languageOf))].filter((l): l is string => !!l && l !== FALLBACK);
  const want = pickLanguage([FALLBACK, ...others]);
  if (want !== FALLBACK) {
    try {
      const [own, ...loaded] = await Promise.all([OWN[want]?.().then((m) => m.default), ...mine(want).map((path) => files[path]!())]);
      for (const catalogue of loaded) addTexts(part, want, catalogue as Catalogue);
      if (own) addTexts("ui", want, own);
      await texts.changeLanguage(want);
    } catch {
      // No signal or a missing file: English is already there.
    }
  }
  if (typeof document !== "undefined") document.documentElement.lang = texts.language;
}

/** Remembers the choice on this device and opens the app again in that language. */
export function chooseLanguage(code: string): void {
  try {
    localStorage.setItem(CHOICE, code);
  } catch {
    // Private mode: the choice lasts until the page is closed, which is now.
  }
  window.location.reload();
}

/**
 * The short form of a unit as people read it ("g", "pc."). The stored value never changes (a piece is `each` in the
 * database, in backups and in the API); only what is shown does. A language lists only the units that differ
 * (`unit.<value>.short` in `locales/<language>.json`); any other unit is shown as it is.
 */
export function unitShort(unit: string): string {
  return texts.t(`unit.${unit}.short`, { ns: "ui", defaultValue: unit });
}

/** The whole name of a unit, one or many ("piece", "pieces"); the short form where a language has no name for it. */
export function unitName(unit: string, count = 1): string {
  return texts.t(`unit.${unit}.name`, { ns: "ui", count, defaultValue: unitShort(unit) });
}
