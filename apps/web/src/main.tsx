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

/* The look is a per-device choice, so it lives in this browser only. */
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
// first screen is drawn, so nothing is shown in the wrong language first.
const otherLanguages = import.meta.glob(["./locales/*/*.json", "!./locales/en/*.json"], { import: "default" });
// What the install is called and opens with is asked at the same time, so the first screen has the right name.
void Promise.all([startLanguage("web", otherLanguages), loadInstall()]).then(([, { productName }]) => {
  void followSavedLanguage();
  document.title = productName;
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
