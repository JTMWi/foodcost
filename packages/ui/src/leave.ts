import { useEffect, useRef } from "react";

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
