import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@foodcost/ui/tokens.css";
import "@foodcost/ui/styles.css";
import "./styles.css";
import { AppearanceProvider, parseAppearance, type Appearance } from "@foodcost/ui";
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppearanceProvider initial={saved()} onChange={remember}>
      <App />
    </AppearanceProvider>
  </StrictMode>,
);
