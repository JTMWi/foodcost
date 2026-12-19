import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@foodcost/ui/tokens.css";
import "@foodcost/ui/styles.css";
import "./styles.css";
import { AppearanceProvider, loadInstall, startLanguage } from "@foodcost/ui";
import { App } from "./App.tsx";
import { savedMode } from "./mode.ts";

// Keeps the screen's own files so a clock kiosk opens with no connection (https only: browsers give no service worker elsewhere).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

const otherLanguages = import.meta.glob(["./locales/*/*.json", "!./locales/en/*.json"], { import: "default" });
void Promise.all([startLanguage("screen", otherLanguages), loadInstall()]).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppearanceProvider initial={{ theme: "ticket", mode: savedMode(), density: "comfortable" }}>
        <App />
      </AppearanceProvider>
    </StrictMode>,
  );
});
