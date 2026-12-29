import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@foodcost/ui/tokens.css";
import "@foodcost/ui/styles.css";
import "./styles.css";
import {
  AppearanceProvider,
  focusFirstInvalid,
  loadInstall,
  parseAppearance,
  followSavedLanguage,
  startLanguage,
  type Appearance,
  preloadScreens,
} from "@foodcost/ui";
import { App } from "./App.tsx";

/* Same look as the phone app on this device: the choice is kept under the same name. */
const STORE = "foodcost.appearance";
function saved(): Appearance | undefined {
  try {
    return parseAppearance(JSON.parse(localStorage.getItem(STORE) ?? "null"));
  } catch {
    return undefined;
  }
}
const remember = (a: Appearance) => {
  try {
    localStorage.setItem(STORE, JSON.stringify(a));
  } catch {
    /* private mode */
  }
};

// Keeps the app's own files on the phone so it opens without signal.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// The words: English is in the app itself; another language (a folder next to locales/en) is fetched before the
// first screen is drawn, so nothing is shown in the wrong language first.
const otherLanguages = import.meta.glob(["./locales/*/*.json", "!./locales/en/*.json"], { import: "default" });
// What the install is called is asked at the same time (kept on the phone for when there is no signal).
void Promise.all([startLanguage("inventory", otherLanguages), loadInstall()]).then(() => {
  void followSavedLanguage();
  focusFirstInvalid();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppearanceProvider initial={saved()} onChange={remember}>
        <App />
      </AppearanceProvider>
    </StrictMode>,
  );
  preloadScreens();
});
