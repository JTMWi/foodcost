import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@foodcost/ui/tokens.css";
import "@foodcost/ui/styles.css";
import "./styles.css";
import { AppearanceProvider, loadInstall, startLanguage } from "@foodcost/ui";
import { App } from "./App.tsx";

const otherLanguages = import.meta.glob(["./locales/*/*.json", "!./locales/en/*.json"], { import: "default" });
void Promise.all([startLanguage("screen", otherLanguages), loadInstall()]).then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppearanceProvider initial={{ theme: "ticket", mode: "dark", density: "comfortable" }}>
        <App />
      </AppearanceProvider>
    </StrictMode>,
  );
});
