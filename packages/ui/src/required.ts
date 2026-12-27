/*
 * Required fields (John, 27 Dec): a field with `required` shows "(required)" by its label, and turns red with a message
 * under it when it is empty after the person left it, or when they try to save the form. The form is then not sent.
 * The browser's own check is replaced: it shows a bubble in the browser's words and none of this.
 */
import { useEffect, useReducer, useRef, useState } from "react";
import { t } from "./texts";

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

const tried = new WeakSet<HTMLFormElement>();
const listeners = new Set<() => void>();
let installed = false;

const isEmpty = (el: Control) => el.value === "";

function onSubmit(e: Event) {
  const form = e.target;
  if (!(form instanceof HTMLFormElement)) return;
  const empty = [...form.querySelectorAll<Control>("[data-fc-required]")].filter(
    (el) => !el.disabled && !el.closest("[hidden]") && isEmpty(el),
  );
  if (empty.length === 0) {
    tried.delete(form);
    return;
  }
  tried.add(form);
  listeners.forEach((l) => l());
  // A form with `noValidate` checks for itself and says what is missing in its own words: the red only follows.
  if (form.noValidate) return;
  // Otherwise the browser's own check used to stop it. Stops the save: React's listener sits below the document.
  e.preventDefault();
  e.stopPropagation();
}

function install() {
  if (installed || typeof document === "undefined") return;
  installed = true;
  document.addEventListener("submit", onSubmit, true);
}

/**
 * For a text field, text area or select that may be `required`. Spread `props` on the control and show `message`
 * (as the field's error). The word "(required)" stands inside the empty field (`inside`), or as `mark` by the label for
 * a control with no room for it (a select, a date).
 */
export function useRequired(required: boolean | undefined, value: string, label: string, inside = true) {
  const ref = useRef<Control | null>(null);
  const [left, setLeft] = useState(false);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!required) return;
    install();
    listeners.add(bump);
    return () => void listeners.delete(bump);
  }, [required]);
  const form = ref.current?.form;
  const showing = !!required && value === "" && (left || (!!form && tried.has(form)));
  return {
    message: showing ? t("components.isRequired", { label }) : null,
    mark: required && !inside ? `(${t("components.requiredMark")})` : null,
    props: {
      ref: (el: Control | null) => {
        ref.current = el;
      },
      onBlur: () => setLeft(true),
      placeholder: required && inside ? `(${t("components.requiredMark")})` : undefined,
      "aria-required": required ? (true as const) : undefined,
      "data-fc-required": required ? "" : undefined,
    },
  };
}
