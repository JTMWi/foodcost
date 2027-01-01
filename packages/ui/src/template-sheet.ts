import { checkCss } from "@foodcost/template-css";

/*
 * The live template's style sheet on the page (ADR 0050, seventh step). Fetched by the template store only when a template
 * has one, so an app's first script does not carry the checker. The sheet is a constructed style sheet adopted by the
 * document: the CSSOM, never an inline style element, so the CSP stays 'self'. Like a look's colours it is not applied in
 * high contrast (the page's root says the mode), and a sheet that does not keep every rule, however it got into the
 * setting, is not applied at all.
 */

let sheet: CSSStyleSheet | null = null;
let shown = "";

const supported = (): boolean =>
  typeof document !== "undefined" &&
  typeof CSSStyleSheet !== "undefined" &&
  "replaceSync" in CSSStyleSheet.prototype &&
  Array.isArray(document.adoptedStyleSheets);

/** Puts the text on the page (empty takes it off); answers whether the page shows it. */
export function applySheet(css: string): boolean {
  if (!supported()) return false;
  const contrast = document.documentElement.dataset.fcMode === "contrast";
  const text = css && !contrast && checkCss(css).length === 0 ? css : "";
  if (text === shown && (text === "" || sheet)) return text !== "";
  shown = text;
  if (text === "") {
    if (sheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    return false;
  }
  if (!sheet) sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  if (!document.adoptedStyleSheets.includes(sheet)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return true;
}
