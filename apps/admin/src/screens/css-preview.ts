import { useEffect, useRef } from "react";

/*
 * The template editor's style sheet on its sample page (ADR 0050, seventh step): a constructed style sheet adopted while the
 * editor is open, with every selector scoped to the sample page, so the editor around it is not restyled. The CSSOM, never an
 * inline style element, so the CSP stays 'self'. Empty text takes the sheet off, and so does leaving the editor.
 */
const supported = (): boolean =>
  typeof document !== "undefined" &&
  typeof CSSStyleSheet !== "undefined" &&
  "replaceSync" in CSSStyleSheet.prototype &&
  Array.isArray(document.adoptedStyleSheets);

export function useCssPreview(text: string): void {
  const sheet = useRef<CSSStyleSheet | null>(null);
  useEffect(() => {
    if (!supported()) return;
    if (!text) {
      if (sheet.current) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet.current);
      return;
    }
    sheet.current ??= new CSSStyleSheet();
    sheet.current.replaceSync(text);
    if (!document.adoptedStyleSheets.includes(sheet.current)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet.current];
  }, [text]);
  useEffect(
    () => () => {
      if (supported() && sheet.current) document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet.current);
    },
    [],
  );
}
