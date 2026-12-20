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

/** The languages this app has files for, English first; set by `startLanguage`. */
let available: string[] = [FALLBACK];
export const availableLanguages = (): readonly string[] => available;
/** Each language written in itself, as a person looks for it in a list. */
export const LANGUAGE_NAMES: Record<string, string> = { en: "English", nl: "Nederlands", fr: "Français" };
/** The language's own name; the code itself for one we have no name for. */
export const languageName = (code: string): string => LANGUAGE_NAMES[code] ?? code;

/** What a server message says to a screen that can write it in its own language (`InputError.say` on the server). */
export interface Say {
  key: string;
  values?: Record<string, string | number>;
}
/** The messages the server sends, in other languages: fetched only with that language, never in English. */
const SERVER: Record<string, () => Promise<{ default: Catalogue }>> = {
  nl: () => import("./server-texts/nl.json"),
  fr: () => import("./server-texts/fr.json"),
};

/**
 * What the server's message says in this language. The server always writes English; a fixed sentence is looked up by itself
 * ("Choose a unit from the list."), a sentence with values by the name it sends (`say`). A sentence the language lacks stays
 * in English, as every other text does.
 */
export function serverText(message: string, say?: Say | null): string {
  if (texts.language === FALLBACK) return message;
  return texts.t(say?.key ?? message, { ns: "server", defaultValue: message, ...(say?.values ?? {}) });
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
  fr: () => import("./locales/fr.json"),
};

/**
 * Call before the first screen is drawn. `files` are the app's catalogue files besides English, by path
 * (`import.meta.glob("./locales/*\/*.json", { import: "default" })`): a new language is a new folder, nothing
 * else. Only the chosen language is fetched. A language that can't be fetched leaves the app in English; a
 * text a language doesn't have yet is shown in English.
 */
export async function startLanguage(part: string, files: TextFiles): Promise<void> {
  // What this business changed in the back office (ADR 0036) is asked for beside the catalogues, so the first screen already has it.
  const changed = fetchTextChanges();
  const mine = (lang: string) => Object.keys(files).filter((path) => languageOf(path) === lang);
  const others = [...new Set(Object.keys(files).map(languageOf))].filter((l): l is string => !!l && l !== FALLBACK);
  available = [FALLBACK, ...others];
  const want = pickLanguage(available);
  if (want !== FALLBACK) {
    try {
      const [own, server, ...loaded] = await Promise.all([
        OWN[want]?.().then((m) => m.default),
        SERVER[want]?.().then((m) => m.default),
        ...mine(want).map((path) => files[path]!()),
      ]);
      if (server) addTexts("server", want, server);
      for (const catalogue of loaded) addTexts(part, want, catalogue as Catalogue);
      if (own) addTexts("ui", want, own);
      await texts.changeLanguage(want);
    } catch {
      // No signal or a missing file: English is already there.
    }
  }
  const overrides = await changed;
  for (const [ns, languages] of Object.entries(overrides)) {
    const mine = languages[texts.language];
    if (mine && (ns === part || ns === "ui" || ns === "ui-arrange")) addTexts(ns, texts.language, mine);
  }
  if (typeof document !== "undefined") document.documentElement.lang = texts.language;
}

/** The texts a business changed, part by part and language by language; nothing when signed out, offline or the server is slow. */
async function fetchTextChanges(): Promise<Record<string, Record<string, Catalogue>>> {
  if (typeof fetch !== "function") return {};
  try {
    const res = await fetch(CHANGED_AT, { credentials: "same-origin", signal: AbortSignal.timeout(3000) });
    if (!res.ok) return {};
    return ((await res.json()) as { overrides?: Record<string, Record<string, Catalogue>> }).overrides ?? {};
  } catch {
    return {};
  }
}

/** Where a person's choice is kept so it follows them to every device (a shared route of the server, `GET`/`PUT /language`). */
const SAVED_AT = "/api/kitchen/language";
/** Where a business's changed texts are read (a shared route of the server, `GET /texts`). */
const CHANGED_AT = "/api/kitchen/texts";

/**
 * Remembers the choice on this device, tells the server (so every other device of this person follows) and opens the app again
 * in that language. Not being signed in, or no signal, only means the choice stays on this device.
 */
export function chooseLanguage(code: string): void {
  try {
    localStorage.setItem(CHOICE, code);
  } catch {
    // Private mode: the choice lasts until the page is closed, which is now.
  }
  const reload = () => window.location.reload();
  if (typeof fetch !== "function") return reload();
  fetch(SAVED_AT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ language: code }),
    credentials: "same-origin",
    keepalive: true,
  }).then(reload, reload);
}

/**
 * A screen with no sign-in follows the language its back office form gives it (`config.language`; null leaves the choice of its own
 * browser). The choice is kept on this device only and the page opens again once, in that language.
 */
export function followDeviceLanguage(code: string | null | undefined): void {
  if (!code || code === texts.language || !available.includes(code)) return;
  try {
    localStorage.setItem(CHOICE, code);
  } catch {
    return;
  }
  window.location.reload();
}

/**
 * Follows what the signed-in person saved on another device: when the server holds a language we have files for and it is not the
 * one this device uses, it is kept here and the app opens again. Quiet when signed out, offline, or nothing was saved. Run once
 * after the first screen is drawn.
 */
export async function followSavedLanguage(): Promise<void> {
  try {
    const res = await fetch(SAVED_AT, { credentials: "same-origin" });
    if (!res.ok) return;
    const saved = ((await res.json()) as { language?: string | null }).language;
    if (!saved || saved === texts.language || chosen() === saved || !available.includes(saved)) return;
    localStorage.setItem(CHOICE, saved);
    window.location.reload();
  } catch {
    // No signal, or not signed in yet: the choice on this device stays.
  }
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
