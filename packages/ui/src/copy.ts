/*
 * Copying text from a button. Browsers give `navigator.clipboard` only on https (and on localhost), and the apps
 * must work on plain http at a network address too, so the old way is tried when the new one is missing or
 * refuses: a text box outside the screen, selected, and the browser's own copy command.
 */

/** True when the text is on the clipboard; false when this browser won't copy here, so the caller can say what to do instead. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused (no permission, or the page lost focus): the old way may still work.
  }
  if (typeof document === "undefined") return false;
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.setAttribute("aria-hidden", "true");
  // Classes, not inline styles: the CSP allows no style attributes.
  box.className = "fc-offscreen";
  document.body.appendChild(box);
  const before = document.activeElement as HTMLElement | null;
  try {
    box.select();
    box.setSelectionRange(0, text.length);
    // Deprecated, and the only thing that copies outside a secure context.
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
    before?.focus?.();
  }
}

/** Selects everything inside an element, so someone can copy it by hand when the browser won't. */
export function selectContents(el: Element | null): void {
  if (!el || typeof window === "undefined") return;
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Hands text to the browser as a file to save. Works on plain http. */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
