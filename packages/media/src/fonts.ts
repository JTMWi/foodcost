/**
 * The fonts a built menu may use (ADR 0029, phase 6): a fixed list of open-licence families, grouped by mood so an owner picks a feel
 * and not a file name. The files are not in git: `scripts/copy-fonts.mjs` copies them from pinned `@fontsource` packages into the screen
 * app's static folder at build time, with each family's licence text. A font that is not on this list is refused; owners cannot upload
 * fonts because a font file has its own licence. A business can add more families by name (`added-fonts.ts`): the server fetches the
 * same open-licence files once and serves them itself.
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

/** What a font id looks like, built in or added by a business. Whether a business has it is checked where a menu is saved. */
export const fontShaped = (id: unknown): id is string => typeof id === "string" && id.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);

/** The letters each kind of font file holds, for the style sheet that names the files. */
export const FONT_RANGES = {
  latin:
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  "latin-ext":
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
} as const;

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
