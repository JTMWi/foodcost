import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { applyLook, parseLook, type Look, type LookFont } from "./look";
import { applyTemplateSheet } from "./template-store";
import { DENSITIES, MODES, THEMES, type Density, type Mode, type ThemeId } from "./tokens";

export interface Appearance {
  theme: ThemeId;
  mode: Mode;
  density: Density;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: "ticket", mode: "light", density: "comfortable" };

/* Only the chosen theme's fonts are downloaded. */
const FONT_LOADERS: Record<ThemeId, () => Promise<unknown>> = {
  ticket: () => import("@fontsource-variable/archivo/wdth.css"),
  label: () =>
    Promise.all([import("@fontsource-variable/atkinson-hyperlegible-next/wght.css"), import("@fontsource/permanent-marker/400.css")]),
  menu: () =>
    Promise.all([
      import("@fontsource-variable/newsreader/opsz.css"),
      import("@fontsource-variable/newsreader/opsz-italic.css"),
      import("@fontsource-variable/hanken-grotesk/wght.css"),
    ]),
};
/* A font the business put over its starting look (ADR 0047): fetched only when a look names it. */
const LOOK_FONT_LOADERS: Record<LookFont, () => Promise<unknown>> = {
  archivo: () => import("@fontsource-variable/archivo/wdth.css"),
  atkinson: () => import("@fontsource-variable/atkinson-hyperlegible-next/wght.css"),
  newsreader: () =>
    Promise.all([import("@fontsource-variable/newsreader/opsz.css"), import("@fontsource-variable/newsreader/opsz-italic.css")]),
  hanken: () => import("@fontsource-variable/hanken-grotesk/wght.css"),
  system: () => Promise.resolve(),
};
/** Fetches the files of a look's font, for the page or for a preview of a look that is not saved yet. */
export function loadLookFont(font: LookFont | null): void {
  if (font) void LOOK_FONT_LOADERS[font]();
}

/** Accepts anything (stored settings can be old or edited) and returns a valid appearance. */
export function parseAppearance(raw: unknown): Appearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(list: readonly T[], v: unknown, d: T): T =>
    typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : d;
  return {
    theme: pick(THEMES, o.theme, DEFAULT_APPEARANCE.theme),
    mode: pick(MODES, o.mode, DEFAULT_APPEARANCE.mode),
    density: pick(DENSITIES, o.density, DEFAULT_APPEARANCE.density),
  };
}

/*
 * The business's look (ADR 0047), as the server answered it. The apps call `rememberLook` with each answer of /me (a screen
 * with its /config); the provider follows it. It wins over the person's own theme and spacing; light, dark or high contrast
 * stays theirs. Kept outside React so that an app can remember it before the provider is drawn.
 */
let businessLook: Look | null = null;
const listeners = new Set<() => void>();
export function rememberLook(raw: unknown): void {
  const next = parseLook(raw);
  if (JSON.stringify(next) === JSON.stringify(businessLook)) return;
  businessLook = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const currentLook = () => businessLook;

interface Ctx {
  /** What the page is drawn in: the business's theme and spacing where it chose, else the person's own. */
  appearance: Appearance;
  /** The person's own choice (what the Account screen edits); the business's look lays over it. */
  own: Appearance;
  setAppearance: (a: Appearance) => void;
  /** The business's look, or null while it follows the standard one. */
  businessLook: Look | null;
}

const AppearanceContext = createContext<Ctx | null>(null);

export function AppearanceProvider({
  initial,
  onChange,
  children,
}: {
  initial?: Partial<Appearance>;
  onChange?: (a: Appearance) => void;
  children: ReactNode;
}) {
  const [own, setState] = useState<Appearance>(() => parseAppearance({ ...DEFAULT_APPEARANCE, ...initial }));
  const look = useSyncExternalStore(subscribe, currentLook, currentLook);
  const appearance = useMemo<Appearance>(() => (look ? { theme: look.theme, mode: own.mode, density: look.density } : own), [look, own]);

  useEffect(() => {
    void FONT_LOADERS[appearance.theme]();
    loadLookFont(look?.font ?? null);
    const el = document.documentElement;
    el.dataset.fcTheme = appearance.theme;
    el.dataset.fcMode = appearance.mode;
    el.dataset.fcDensity = appearance.density;
    el.style.colorScheme = appearance.mode === "dark" ? "dark" : "light";
    applyLook(el, look, appearance.mode);
    applyTemplateSheet();
  }, [appearance, look]);

  const value = useMemo<Ctx>(
    () => ({
      appearance,
      own,
      businessLook: look,
      setAppearance: (a) => {
        const next = parseAppearance(a);
        setState(next);
        onChange?.(next);
      },
    }),
    [appearance, own, look, onChange],
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): Ctx {
  const ctx = useContext(AppearanceContext);
  if (!ctx) throw new Error("useAppearance must be used inside <AppearanceProvider>");
  return ctx;
}
