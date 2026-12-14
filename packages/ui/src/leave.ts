import { useEffect, useRef, useState } from "react";

/**
 * Warns before the page is closed or reloaded with a form that was changed and not saved (a reload, a closed tab or a
 * pull-to-refresh on a phone). Spread the result on the `<form>`: the first change marks it. Going to another screen
 * of the app unmounts the form, so nothing is asked then.
 */
export function useLeaveWarning() {
  const changed = useRef(false);
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => {
      if (!changed.current) return;
      e.preventDefault();
      // Older browsers read this; the text itself is never shown.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);
  return { onChange: () => void (changed.current = true) };
}

/*
 * An entry that is typed in and not saved yet, on a screen without a `<form>` (the delivery form of the stock app).
 * The screen says so with `useUnsavedEntry`; the app's router asks `heldBack` before it shows another screen, and
 * the screen then asks the person whether to stay or to leave.
 */
let holder: { ask: (to: string) => void } | null = null;

/** For an app's router: true when the screen on show holds an unsaved entry. That screen now asks the person. */
export function heldBack(to: string): boolean {
  if (!holder) return false;
  holder.ask(to);
  return true;
}

/**
 * `unsaved` is true while something is filled in that a save would send. Returns where the person wanted to go
 * (`askedFor`, null while nobody asked), `stay` to carry on, and `leave`, which lets go and gives that place back.
 * A reload or a closed tab asks too, the way `useLeaveWarning` does.
 */
export function useUnsavedEntry(unsaved: boolean) {
  const [askedFor, setAskedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!unsaved) {
      setAskedFor(null);
      return;
    }
    const me = { ask: (to: string) => setAskedFor(to) };
    holder = me;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", ask);
    return () => {
      if (holder === me) holder = null;
      window.removeEventListener("beforeunload", ask);
    };
  }, [unsaved]);
  return {
    askedFor,
    stay: () => setAskedFor(null),
    leave: () => {
      holder = null;
      return askedFor;
    },
  };
}
