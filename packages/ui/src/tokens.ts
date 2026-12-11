/**
 * Design tokens: the single source of truth for every theme.
 *
 * A theme only changes these values plus one signature detail in styles.css.
 * Layout, components and wording are shared by all themes, so adding a theme
 * never touches a screen.
 */

export const THEMES = ["ticket", "label", "menu"] as const;
export type ThemeId = (typeof THEMES)[number];

export const MODES = ["light", "dark", "contrast"] as const;
export type Mode = (typeof MODES)[number];

export const DENSITIES = ["comfortable", "compact"] as const;
export type Density = (typeof DENSITIES)[number];

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  description: string;
}

export const THEME_INFO: Record<ThemeId, ThemeInfo> = {
  ticket: { id: "ticket", name: "Pass ticket", description: "Bold and fast, like the tickets on the kitchen rail." },
  label: { id: "label", name: "Prep label", description: "Tape labels and coloured dots, extra legible." },
  menu: { id: "menu", name: "Menu card", description: "Calm serif type with dotted leaders, like a printed menu." },
};

/** Colours a screen needs. Names say what a colour does, not what it looks like. */
export interface Palette {
  /** Behind the app (desktop margins, around the phone layout). */
  surround: string;
  /** The screen itself. */
  paper: string;
  ink: string;
  inkMuted: string;
  rule: string;
  /** Primary buttons and the active navigation item. */
  action: string;
  onAction: string;
  header: string;
  onHeader: string;
  /** Missing data that needs attention (no price yet). */
  attention: string;
  onAttention: string;
  /** Over target, low stock, price went up. Used for text. */
  bad: string;
  /** Under target, in stock. Used for text and status marks. */
  good: string;
  /** Inputs and steppers. */
  field: string;
  /** Background of the meter track. */
  track: string;
}

export interface Shape {
  radiusControl: string;
  radiusPill: string;
  border: string;
}

export interface Type {
  body: string;
  display: string;
  numbers: string;
  /** font-stretch for big numbers (100% = normal). */
  numberStretch: string;
  displayWeight: number;
}

export interface ThemeTokens {
  palettes: Record<Mode, Palette>;
  shape: Shape;
  type: Type;
}

const contrastPalette = (header: string, attention: string): Palette => ({
  surround: "#d9d9d9",
  paper: "#ffffff",
  ink: "#000000",
  inkMuted: "#2b2b2b",
  rule: "#000000",
  action: "#000000",
  onAction: "#ffffff",
  header,
  onHeader: header === "#000000" ? "#ffffff" : "#000000",
  attention,
  onAttention: "#000000",
  bad: "#9a0000",
  good: "#005a1e",
  field: "#ffffff",
  track: "#d0d0d0",
});

export const TOKENS: Record<ThemeId, ThemeTokens> = {
  ticket: {
    palettes: {
      light: {
        surround: "#e3e6e9",
        paper: "#fcfcfa",
        ink: "#17191b",
        inkMuted: "#5a5f65",
        rule: "#b9bdc1",
        action: "#17191b",
        onAction: "#fcfcfa",
        header: "#2b2f33",
        onHeader: "#fcfcfa",
        attention: "#f3d34a",
        onAttention: "#17191b",
        bad: "#b42318",
        good: "#1f7a3a",
        field: "#ffffff",
        track: "#e3e6e9",
      },
      dark: {
        surround: "#141618",
        paper: "#1d2023",
        ink: "#eceeef",
        inkMuted: "#a5abb1",
        rule: "#3d4248",
        action: "#eceeef",
        onAction: "#16181a",
        header: "#2f3439",
        onHeader: "#eceeef",
        attention: "#e7c53a",
        onAttention: "#16181a",
        bad: "#ff8a7d",
        good: "#79d697",
        field: "#262a2e",
        track: "#33383d",
      },
      contrast: contrastPalette("#000000", "#ffe100"),
    },
    shape: { radiusControl: "6px", radiusPill: "999px", border: "2px" },
    type: {
      body: "'Archivo Variable', system-ui, sans-serif",
      display: "'Archivo Variable', system-ui, sans-serif",
      numbers: "'Archivo Variable', system-ui, sans-serif",
      numberStretch: "68%",
      displayWeight: 800,
    },
  },
  label: {
    palettes: {
      light: {
        surround: "#d3d8dc",
        paper: "#f6f7f7",
        ink: "#1b2a3a",
        inkMuted: "#4c5a67",
        rule: "#d5d9dc",
        action: "#1b2a3a",
        onAction: "#ffffff",
        header: "#efe3bf",
        onHeader: "#1b2a3a",
        attention: "#fbe3e6",
        onAttention: "#8a1022",
        bad: "#b3172d",
        good: "#23804a",
        field: "#ffffff",
        track: "#dfe3e6",
      },
      dark: {
        surround: "#10171e",
        paper: "#18212b",
        ink: "#e8eef3",
        inkMuted: "#a9b6c2",
        rule: "#2e3a46",
        action: "#e8eef3",
        onAction: "#18212b",
        header: "#d6c99f",
        onHeader: "#1b2a3a",
        attention: "#4a1b24",
        onAttention: "#ffd5db",
        bad: "#ff8a97",
        good: "#62d18c",
        field: "#212c37",
        track: "#2b3641",
      },
      contrast: contrastPalette("#ffe9a8", "#ffd5db"),
    },
    shape: { radiusControl: "10px", radiusPill: "999px", border: "2px" },
    type: {
      body: "'Atkinson Hyperlegible Next Variable', system-ui, sans-serif",
      display: "'Permanent Marker', 'Atkinson Hyperlegible Next Variable', cursive",
      numbers: "'Permanent Marker', 'Atkinson Hyperlegible Next Variable', cursive",
      numberStretch: "100%",
      displayWeight: 400,
    },
  },
  menu: {
    palettes: {
      light: {
        surround: "#d5dbd2",
        paper: "#edf0e8",
        ink: "#1f2a24",
        inkMuted: "#525e57",
        rule: "#6b766f",
        action: "#1f2a24",
        onAction: "#edf0e8",
        header: "#edf0e8",
        onHeader: "#1f2a24",
        attention: "#edf0e8",
        onAttention: "#7a2335",
        bad: "#7a2335",
        good: "#2f6b45",
        field: "#edf0e8",
        track: "#cfd6cc",
      },
      dark: {
        surround: "#121814",
        paper: "#1a211d",
        ink: "#e6ebe3",
        inkMuted: "#a6b2aa",
        rule: "#7d8a82",
        action: "#e6ebe3",
        onAction: "#1a211d",
        header: "#1a211d",
        onHeader: "#e6ebe3",
        attention: "#1a211d",
        onAttention: "#f2a7b6",
        bad: "#f2a7b6",
        good: "#92d3a8",
        field: "#1a211d",
        track: "#2e3832",
      },
      contrast: contrastPalette("#ffffff", "#ffffff"),
    },
    shape: { radiusControl: "2px", radiusPill: "2px", border: "1.5px" },
    type: {
      body: "'Hanken Grotesk Variable', system-ui, sans-serif",
      display: "'Newsreader Variable', Georgia, serif",
      numbers: "'Newsreader Variable', Georgia, serif",
      numberStretch: "100%",
      displayWeight: 500,
    },
  },
};

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

/** CSS custom properties for one theme and mode. */
export function cssVariables(theme: ThemeId, mode: Mode): Record<string, string> {
  const t = TOKENS[theme];
  const vars: Record<string, string> = {};
  for (const [k, v] of Object.entries(t.palettes[mode])) vars[`--fc-${kebab(k)}`] = v;
  vars["--fc-radius-control"] = t.shape.radiusControl;
  vars["--fc-radius-pill"] = t.shape.radiusPill;
  vars["--fc-border"] = mode === "contrast" ? "3px" : t.shape.border;
  vars["--fc-font-body"] = t.type.body;
  vars["--fc-font-display"] = t.type.display;
  vars["--fc-font-numbers"] = t.type.numbers;
  vars["--fc-number-stretch"] = t.type.numberStretch;
  vars["--fc-display-weight"] = String(t.type.displayWeight);
  return vars;
}

/** The whole token set as a stylesheet: one rule per theme and mode. */
export function tokensStylesheet(): string {
  let css = "";
  for (const theme of THEMES) {
    for (const mode of MODES) {
      const body = Object.entries(cssVariables(theme, mode))
        .map(([k, v]) => `  ${k}: ${v};`)
        .join("\n");
      css += `[data-fc-theme="${theme}"][data-fc-mode="${mode}"] {\n${body}\n}\n`;
    }
  }
  return css;
}
