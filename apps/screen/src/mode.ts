/** A screen's light or dark look is the choice of the tablet it runs on: kept on the device, never sent to the server. */
const KEY = "fc.screen.mode";
export type Mode = "light" | "dark";

/** The saved look, or dark (the kitchen's start) when none was chosen or the browser keeps nothing. */
export function savedMode(): Mode {
  try {
    return localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function saveMode(mode: Mode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // Nothing is kept: the choice still holds until the page is reloaded.
  }
}
