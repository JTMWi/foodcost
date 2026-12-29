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
  secureConnection,
  followSavedLanguage,
  startLanguage,
  type Appearance,
  preloadScreens,
} from "@foodcost/ui";
import { App } from "./App.tsx";
import { takePlaceLink } from "./here.ts";

/* Same look as the other apps on this device: the choice is kept under the same name. */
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

// Shows notifications when the app is closed (ADR 0033). It keeps no files, and browsers only allow it on https.
if (import.meta.env.PROD && secureConnection() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// The words: English is in the app itself; another language (a folder next to locales/en) is fetched before the
// first screen is drawn. What the install is called is asked at the same time: where only shifts are planned,
// that name is this app's name too.
const otherLanguages = import.meta.glob(["./locales/*/*.json", "!./locales/en/*.json"], { import: "default" });
// A link from a screen's code or a door tag is taken first, so the address is My shifts before the app reads it.
takePlaceLink();
void Promise.all([startLanguage("shifts", otherLanguages), loadInstall()]).then(([, install]) => {
  void followSavedLanguage();
  if (install.startApp === "shifts") document.title = install.productName;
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
