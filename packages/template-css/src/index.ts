/*
 * The checked style sheet of a template (ADR 0050, seventh step). A template may carry one style sheet; this package says what
 * it may hold and nothing else, so that the editor (in the browser) and the server (`cleanTemplate`) run the same check. It
 * imports nothing and has no dependency, like `@foodcost/api-contract`, so every app may use it.
 *
 * The rules, John's decision 10 (option B) of 31 December 2026 with his choice of 1 January 2027 to allow hiding:
 * - a rule names only published class names (`PUBLISHED_CLASSES`), with pseudo-classes from a short list; no element names,
 *   ids or attributes, so a rename inside the apps can't break a template unnoticed (a published name is kept like a route);
 * - a declaration sets only allow-listed properties (`ALLOWED_PROPERTIES`) or our own custom properties (`--fc-...`); hiding
 *   (`display: none`, `visibility`) is allowed;
 * - no `url(...)`, no `@import`, no at-rule but a width-based `@media`, no escapes, no markup: the sheet can't fetch anything
 *   or break out of the page. It is applied through the CSSOM, never as an inline style element, so the CSP stays 'self'.
 * Every problem names its line and says what to change.
 */

/** The most a template's style sheet may hold, in characters. */
export const CSS_MAX = 32 * 1024;

/**
 * The class names a style sheet may name (without the dot): the parts of a page the apps keep under these names. A name is
 * taken off this list only with a note in the changelog, and a test of each app checks that every name is still drawn.
 */
export const PUBLISHED_CLASSES = [
  // The page
  "fc-screen",
  "fc-app",
  "fc-body",
  "fc-skip",
  "fc-backlink",
  // The black band: title, kicker, the tab menu and the action menu under it
  "fc-header",
  "fc-header__row",
  "fc-header__kicker",
  "fc-header__title",
  "fc-header__action-menu",
  "fc-tab-menu",
  "fc-view-menu",
  "fc-sidebar",
  // The wait time screen (the screen app's own style sheet declares these)
  "sc-board",
  "sc-board__columns",
  "sc-board__column",
  "sc-board__column--ready",
  "sc-board__list",
  "sc-board__order",
  "sc-board__who",
  "sc-board__number",
  "sc-board__note",
  // The template's regions and blocks
  "fc-arr",
  "fc-arr__filters",
  "fc-arr__main",
  "fc-arr__panel",
  "fc-arr__foot",
  "fc-arr__block",
  "fc-block",
  // Buttons, chips, fields
  "fc-button",
  "fc-button--secondary",
  "fc-chip",
  "fc-chips",
  "fc-togglechips",
  "fc-field",
  "fc-field__hint",
  "fc-field__error",
  "fc-check",
  "fc-actions",
  "fc-row",
  // Lists, figures, words
  "fc-line",
  "fc-line--total",
  "fc-line__label",
  "fc-line__value",
  "fc-line__sub",
  "fc-figure",
  "fc-figure__value",
  "fc-figure__caption",
  "fc-meter",
  "fc-meter__track",
  "fc-meter__fill",
  "fc-mark",
  "fc-notice",
  "fc-notice--error",
  "fc-toast",
  "fc-empty",
  "fc-lead",
  "fc-muted",
  "fc-h2",
  "fc-sub-h",
  "fc-details",
  "fc-iconlink",
  "fc-taplink",
  "fc-linkline",
  // The back office
  "bo-main",
  "bo-cards",
  "bo-card",
  "bo-panel",
] as const;
export type PublishedClass = (typeof PUBLISHED_CLASSES)[number];

/** The pseudo-classes a selector may add to a published name. `nth-child` takes its usual argument. */
export const PSEUDO_CLASSES = [
  "hover",
  "focus",
  "focus-visible",
  "focus-within",
  "active",
  "disabled",
  "checked",
  "first-child",
  "last-child",
  "only-child",
  "nth-child",
  "empty",
] as const;

/** The properties a declaration may set, besides our own custom properties `--fc-...`. */
export const ALLOWED_PROPERTIES = [
  // Colours and surfaces
  "color",
  "background",
  "background-color",
  "background-image",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-color",
  "border-width",
  "border-style",
  "border-radius",
  "outline",
  "outline-color",
  "outline-width",
  "outline-offset",
  "box-shadow",
  "opacity",
  // Spacing and size
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-block",
  "margin-inline",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-block",
  "padding-inline",
  "gap",
  "row-gap",
  "column-gap",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "max-height",
  "aspect-ratio",
  // Flex and grid placement
  "display",
  "visibility",
  "flex",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "align-self",
  "align-content",
  "justify-content",
  "justify-items",
  "justify-self",
  "place-items",
  "order",
  "grid-template-columns",
  "grid-template-rows",
  "grid-column",
  "grid-row",
  "grid-area",
  // Text
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-transform",
  "text-decoration",
  "text-decoration-color",
  "text-underline-offset",
  "white-space",
  "overflow-wrap",
  "word-break",
] as const;

/** The functions a value may call. `url(...)` is deliberately not one of them. */
const VALUE_FUNCTIONS = [
  "rgb",
  "rgba",
  "hsl",
  "hsla",
  "oklch",
  "oklab",
  "color-mix",
  "var",
  "calc",
  "min",
  "max",
  "clamp",
  "linear-gradient",
  "repeating-linear-gradient",
  "radial-gradient",
  "repeat",
  "minmax",
  "fit-content",
] as const;

export type CssProblemKind = "tooBig" | "syntax" | "atRule" | "mediaQuery" | "selector" | "name" | "pseudo" | "property" | "value";

/** One problem of a style sheet: the line it is on (from 1), what kind of problem, and the text in question. */
export interface CssProblem {
  line: number;
  problem: CssProblemKind;
  detail: string;
}

/** A rule as the parser read it: its selectors (trimmed), its declarations, and the media query around it, if any. */
export interface CssRule {
  line: number;
  selectors: string[];
  declarations: { property: string; value: string; line: number }[];
  media: string | null;
}

export interface CssReading {
  rules: CssRule[];
  problems: CssProblem[];
}

const CLASS_RE = /^[a-z][a-z0-9_-]*$/;
const CUSTOM_RE = /^--fc-[a-z0-9-]+$/;
const NTH_RE = /^(odd|even|[0-9n+\s-]+)$/;
const MEDIA_RE =
  /^(screen\s+and\s+)?\(\s*(min-width|max-width|width)\s*:\s*[0-9.]+(px|em|rem)\s*\)(\s+and\s+\(\s*(min-width|max-width|width)\s*:\s*[0-9.]+(px|em|rem)\s*\))*$/i;

/**
 * Reads a style sheet and lists its problems. With no problem the rules are what the sheet says, ready to be printed again
 * (`printCss`, which the editor uses to scope a preview to the sample page). Comments are allowed and dropped.
 */
export function readCss(text: string): CssReading {
  const problems: CssProblem[] = [];
  const rules: CssRule[] = [];
  if (text.length > CSS_MAX) problems.push({ line: 1, problem: "tooBig", detail: `${text.length}` });
  const src = blankComments(text);
  let i = 0;
  const lineAt = (pos: number): number => {
    let line = 1;
    for (let k = 0; k < pos && k < src.length; k++) if (src[k] === "\n") line++;
    return line;
  };
  /** Reads statements up to the closing brace of the block (or the end), as rules under the given media query. */
  const readBlock = (media: string | null, depth: number): void => {
    while (i < src.length) {
      skipSpace();
      if (i >= src.length) return;
      if (src[i] === "}") {
        if (depth === 0) {
          problems.push({ line: lineAt(i), problem: "syntax", detail: "}" });
          i++;
          continue;
        }
        i++;
        return;
      }
      const start = i;
      const prelude = readUntil(["{", ";", "}"]);
      if (i >= src.length || src[i] !== "{") {
        // A stray statement with no block: nothing of the sheet's may stand outside a rule.
        problems.push({ line: lineAt(start), problem: "syntax", detail: prelude.trim() || (i < src.length ? src[i]! : "") });
        if (i < src.length && src[i] !== "}") i++;
        continue;
      }
      i++; // {
      const head = prelude.trim();
      const line = lineAt(start);
      if (head.startsWith("@")) {
        const m = /^@([a-z-]+)\s*(.*)$/is.exec(head);
        const name = m?.[1]?.toLowerCase() ?? "";
        const query = (m?.[2] ?? "").trim();
        if (name !== "media") {
          problems.push({ line, problem: "atRule", detail: `@${name}` });
          skipBlock();
          continue;
        }
        if (media !== null || !MEDIA_RE.test(query)) {
          problems.push({ line, problem: "mediaQuery", detail: query });
          skipBlock();
          continue;
        }
        readBlock(query.replace(/\s+/g, " "), depth + 1);
        continue;
      }
      // A rule: its selectors, then declarations up to its closing brace.
      const selectors = head
        .split(",")
        .map((s) => s.replace(/\s+/g, " ").trim())
        .filter((s) => s.length > 0);
      if (selectors.length === 0) problems.push({ line, problem: "selector", detail: "" });
      for (const s of selectors) checkSelector(s, line, problems);
      const declarations: CssRule["declarations"] = [];
      for (;;) {
        skipSpace();
        if (i >= src.length) {
          problems.push({ line: lineAt(src.length - 1), problem: "syntax", detail: "{" });
          break;
        }
        if (src[i] === "}") {
          i++;
          break;
        }
        if (src[i] === "{") {
          problems.push({ line: lineAt(i), problem: "syntax", detail: "{" });
          i++;
          skipBlock();
          continue;
        }
        const dStart = i;
        const decl = readUntil([";", "}"]).trim();
        if (i < src.length && src[i] === ";") i++;
        if (!decl) continue;
        const colon = decl.indexOf(":");
        const dLine = lineAt(dStart);
        if (colon < 1) {
          problems.push({ line: dLine, problem: "syntax", detail: decl });
          continue;
        }
        const property = decl.slice(0, colon).trim().toLowerCase();
        const value = decl.slice(colon + 1).trim();
        const ok = checkDeclaration(property, value, dLine, problems);
        if (ok) declarations.push({ property, value: value.replace(/\s+/g, " "), line: dLine });
      }
      rules.push({ line, selectors, declarations, media });
    }
  };
  function skipSpace(): void {
    while (i < src.length && /\s/.test(src[i]!)) i++;
  }
  /** Reads up to (not including) one of the stop characters outside a string, and answers what was read. */
  function readUntil(stops: string[]): string {
    const from = i;
    let quote: string | null = null;
    let parens = 0;
    while (i < src.length) {
      const c = src[i]!;
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === "(") parens++;
      else if (c === ")") parens = Math.max(0, parens - 1);
      else if (parens === 0 && stops.includes(c)) break;
      i++;
    }
    return src.slice(from, i);
  }
  /** Skips to the end of the block just opened (its matching brace), strings and nesting included. */
  function skipBlock(): void {
    let depth = 1;
    while (i < src.length && depth > 0) {
      readUntil(["{", "}"]);
      if (i >= src.length) break;
      depth += src[i] === "{" ? 1 : -1;
      i++;
    }
  }
  readBlock(null, 0);
  return { rules, problems };
}

/** The problems of a style sheet; empty when it keeps every rule. */
export function checkCss(text: string): CssProblem[] {
  return readCss(text).problems;
}

/** Replaces comments with spaces (newlines kept, so lines stay right); an unclosed comment runs to the end. */
function blankComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?(\*\/|$)/g, (m) => m.replace(/[^\n]/g, " "));
}

function checkSelector(selector: string, line: number, problems: CssProblem[]): void {
  // Compounds separated by combinators: a space, >, + or ~.
  const compounds = selector
    .split(/\s*[>+~]\s*|\s+/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
  if (compounds.length === 0 || /[>+~]\s*$/.test(selector) || /^\s*[>+~]/.test(selector)) {
    problems.push({ line, problem: "selector", detail: selector });
    return;
  }
  for (const compound of compounds) {
    if (!compound.startsWith(".")) {
      problems.push({ line, problem: "selector", detail: compound });
      continue;
    }
    // .name.other:hover:nth-child(2n) → classes and pseudo-classes in turn.
    let rest = compound;
    let classes = 0;
    while (rest.length > 0) {
      if (rest.startsWith(".")) {
        const m = /^\.([A-Za-z0-9_-]+)/.exec(rest);
        if (!m) {
          problems.push({ line, problem: "selector", detail: compound });
          return;
        }
        const name = m[1]!;
        if (!CLASS_RE.test(name) || !(PUBLISHED_CLASSES as readonly string[]).includes(name)) {
          problems.push({ line, problem: "name", detail: `.${name}` });
        }
        classes++;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith("::")) {
        problems.push({ line, problem: "pseudo", detail: rest });
        return;
      } else if (rest.startsWith(":")) {
        const m = /^:([a-z-]+)(\(([^()]*)\))?/.exec(rest);
        if (!m) {
          problems.push({ line, problem: "selector", detail: compound });
          return;
        }
        const name = m[1]!;
        const arg = m[3];
        const known = (PSEUDO_CLASSES as readonly string[]).includes(name);
        const argOk = name === "nth-child" ? arg !== undefined && NTH_RE.test(arg.trim()) : arg === undefined;
        if (!known || !argOk) problems.push({ line, problem: "pseudo", detail: m[0] });
        rest = rest.slice(m[0].length);
      } else {
        problems.push({ line, problem: "selector", detail: compound });
        return;
      }
    }
    if (classes === 0) problems.push({ line, problem: "selector", detail: compound });
  }
}

/** Checks one declaration; answers whether it is kept. */
function checkDeclaration(property: string, value: string, line: number, problems: CssProblem[]): boolean {
  if (!(CUSTOM_RE.test(property) || (ALLOWED_PROPERTIES as readonly string[]).includes(property))) {
    problems.push({ line, problem: "property", detail: property });
    return false;
  }
  const plain = value.replace(/\s*!important\s*$/i, "").trim();
  if (!plain) {
    problems.push({ line, problem: "value", detail: `${property}: ${value}` });
    return false;
  }
  // No escapes, no markup, no at-signs, nothing that could open a block or fetch a file.
  if (/[\\<>{}@;]/.test(plain) || /\/\*|\*\//.test(plain)) {
    problems.push({ line, problem: "value", detail: `${property}: ${value}` });
    return false;
  }
  const calls = plain.matchAll(/([a-zA-Z-]+)\s*\(/g);
  for (const m of calls) {
    if (!(VALUE_FUNCTIONS as readonly string[]).includes(m[1]!.toLowerCase())) {
      problems.push({ line, problem: "value", detail: `${property}: ${value}` });
      return false;
    }
  }
  // A string may hold only plain words (font names): no quotes of the other kind inside, no slashes.
  for (const m of plain.matchAll(/"([^"]*)"|'([^']*)'/g)) {
    const inner = m[1] ?? m[2] ?? "";
    if (/[\\/"'()]/.test(inner)) {
      problems.push({ line, problem: "value", detail: `${property}: ${value}` });
      return false;
    }
  }
  return true;
}

/**
 * Prints rules back as a style sheet. With `scope`, every selector is put under it (`.bo-sample .fc-header`), which is how
 * the editor shows a sheet on its sample page without restyling the editor itself.
 */
export function printCss(rules: CssRule[], scope?: string): string {
  const out: string[] = [];
  let open: string | null = null;
  const close = () => {
    if (open !== null) out.push("}");
    open = null;
  };
  for (const r of rules) {
    if (r.media !== open) {
      close();
      if (r.media !== null) {
        out.push(`@media ${r.media} {`);
        open = r.media;
      }
    }
    const pad = r.media !== null ? "  " : "";
    const selectors = r.selectors.map((s) => (scope ? `${scope} ${s}` : s)).join(", ");
    out.push(`${pad}${selectors} {`);
    for (const d of r.declarations) out.push(`${pad}  ${d.property}: ${d.value};`);
    out.push(`${pad}}`);
  }
  close();
  return out.join("\n");
}

/** The English sentence for a problem, as the server refuses a template with it. */
export function describeCssProblem(p: CssProblem): string {
  const at = `Line ${p.line}`;
  switch (p.problem) {
    case "tooBig":
      return `The style sheet is ${p.detail} characters long; keep it under ${CSS_MAX}.`;
    case "syntax":
      return `${at}: this is not a rule. Write selectors, then declarations between braces, each ending with a semicolon.`;
    case "atRule":
      return `${at}: ${p.detail} is not allowed. Only @media with a width is.`;
    case "mediaQuery":
      return `${at}: @media may only ask for a width, such as (min-width: 700px), and not inside another @media.`;
    case "selector":
      return `${at}: "${p.detail}" is not a selector the style sheet may use. Name published class names, such as .fc-header, with a space, > or a pseudo-class between them.`;
    case "name":
      return `${at}: ${p.detail} is not a published class name. The editor lists the names a style sheet may use.`;
    case "pseudo":
      return `${at}: "${p.detail}" is not allowed. Pseudo-classes may be ${PSEUDO_CLASSES.map((s) => `:${s}`).join(", ")}.`;
    case "property":
      return `${at}: the property "${p.detail}" is not allowed. The editor lists the properties a style sheet may set, and --fc- custom properties are fine.`;
    case "value":
      return `${at}: the value of "${p.detail}" is not allowed: no url(), no escapes, no markup, only colours, sizes, words and the usual functions.`;
  }
}
