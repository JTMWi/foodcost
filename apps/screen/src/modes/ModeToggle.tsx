import { textsOf, useAppearance } from "@foodcost/ui";
import { saveMode } from "../mode.ts";
import en from "../locales/en/kitchen.json";

const t = textsOf("screen", en);

/** A button in a display's header that switches the screen between its light and dark look. */
export function ModeToggle() {
  const { appearance, setAppearance } = useAppearance();
  const dark = appearance.mode !== "light";
  return (
    <button
      type="button"
      className="sc-button sc-button--quiet"
      onClick={() => {
        const mode = dark ? "light" : "dark";
        saveMode(mode);
        setAppearance({ ...appearance, mode });
      }}
    >
      {dark ? t("kitchen.lightLook") : t("kitchen.darkLook")}
    </button>
  );
}
