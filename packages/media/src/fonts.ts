/**
 * The fonts a built menu may use (ADR 0029, phase 6): a fixed list of open-licence families, grouped by mood so an owner picks a feel
 * and not a file name. The files are not in git: `scripts/copy-fonts.mjs` copies them from pinned `@fontsource` packages into the screen
 * app's static folder at build time, with each family's licence text. A font that is not on this list is refused; owners cannot upload
 * fonts because a font file has its own licence.
 */
export const FONT_MOODS = ["serif", "sans", "rounded", "slab", "display", "script", "condensed"] as const;
export type FontMood = (typeof FONT_MOODS)[number];

export interface FontFamily {
  /** The `@fontsource` package name and the folder it is served from. */
  id: string;
  /** The family name in CSS. */
  name: string;
  mood: FontMood;
}

const f = (id: string, name: string, mood: FontMood): FontFamily => ({ id, name, mood });

export const FONTS: readonly FontFamily[] = [
  f("playfair-display", "Playfair Display", "serif"),
  f("lora", "Lora", "serif"),
  f("merriweather", "Merriweather", "serif"),
  f("cormorant-garamond", "Cormorant Garamond", "serif"),
  f("libre-baskerville", "Libre Baskerville", "serif"),
  f("crimson-text", "Crimson Text", "serif"),
  f("eb-garamond", "EB Garamond", "serif"),
  f("inter", "Inter", "sans"),
  f("lato", "Lato", "sans"),
  f("open-sans", "Open Sans", "sans"),
  f("montserrat", "Montserrat", "sans"),
  f("raleway", "Raleway", "sans"),
  f("work-sans", "Work Sans", "sans"),
  f("source-sans-3", "Source Sans 3", "sans"),
  f("dm-sans", "DM Sans", "sans"),
  f("nunito", "Nunito", "rounded"),
  f("quicksand", "Quicksand", "rounded"),
  f("poppins", "Poppins", "rounded"),
  f("varela-round", "Varela Round", "rounded"),
  f("fredoka", "Fredoka", "rounded"),
  f("zilla-slab", "Zilla Slab", "slab"),
  f("bitter", "Bitter", "slab"),
  f("arvo", "Arvo", "slab"),
  f("alfa-slab-one", "Alfa Slab One", "slab"),
  f("bebas-neue", "Bebas Neue", "display"),
  f("abril-fatface", "Abril Fatface", "display"),
  f("anton", "Anton", "display"),
  f("righteous", "Righteous", "display"),
  f("lobster", "Lobster", "display"),
  f("pacifico", "Pacifico", "script"),
  f("dancing-script", "Dancing Script", "script"),
  f("caveat", "Caveat", "script"),
  f("sacramento", "Sacramento", "script"),
  f("great-vibes", "Great Vibes", "script"),
  f("oswald", "Oswald", "condensed"),
  f("barlow-condensed", "Barlow Condensed", "condensed"),
  f("archivo-narrow", "Archivo Narrow", "condensed"),
  f("saira-condensed", "Saira Condensed", "condensed"),
];

export const fontById = (id: unknown): FontFamily | undefined => FONTS.find((x) => x.id === id);

/** What shows while a font loads, or if it never does. */
export const FALLBACK: Record<FontMood, string> = {
  serif: "Georgia, 'Times New Roman', serif",
  sans: "system-ui, -apple-system, 'Segoe UI', sans-serif",
  rounded: "system-ui, -apple-system, 'Segoe UI', sans-serif",
  slab: "Rockwell, Georgia, serif",
  display: "Impact, 'Arial Black', sans-serif",
  script: "'Brush Script MT', cursive",
  condensed: "'Arial Narrow', Arial, sans-serif",
};
