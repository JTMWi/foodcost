import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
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
    Promise.all([
      import("@fontsource-variable/atkinson-hyperlegible-next/wght.css"),
      import("@fontsource/permanent-marker/400.css"),
    ]),
  menu: () =>
    Promise.all([
      import("@fontsource-variable/newsreader/opsz.css"),
      import("@fontsource-variable/newsreader/opsz-italic.css"),
      import("@fontsource-variable/hanken-grotesk/wght.css"),
    ]),
};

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

interface Ctx {
  appearance: Appearance;
  setAppearance: (a: Appearance) => void;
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
  const [appearance, setState] = useState<Appearance>(() => parseAppearance({ ...DEFAULT_APPEARANCE, ...initial }));

  useEffect(() => {
    void FONT_LOADERS[appearance.theme]();
    const el = document.documentElement;
    el.dataset.fcTheme = appearance.theme;
    el.dataset.fcMode = appearance.mode;
    el.dataset.fcDensity = appearance.density;
    el.style.colorScheme = appearance.mode === "dark" ? "dark" : "light";
  }, [appearance]);

  const value = useMemo<Ctx>(
    () => ({
      appearance,
      setAppearance: (a) => {
        const next = parseAppearance(a);
        setState(next);
        onChange?.(next);
      },
    }),
    [appearance, onChange],
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): Ctx {
  const ctx = useContext(AppearanceContext);
  if (!ctx) throw new Error("useAppearance must be used inside <AppearanceProvider>");
  return ctx;
}
