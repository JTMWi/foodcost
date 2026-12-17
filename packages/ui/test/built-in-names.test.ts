import { describe, expect, it, vi } from "vitest";
import en from "../src/locales/en.json";
import nl from "../src/locales/nl.json";
import fr from "../src/locales/fr.json";

describe("the names the apps start with", () => {
  it("have a Dutch and a French text for every allergen, waste reason and department", () => {
    const names = Object.keys(en).filter((k) => k.startsWith("names."));
    expect(names.filter((k) => k.startsWith("names.allergen."))).toHaveLength(14);
    for (const key of names) {
      expect(nl[key as keyof typeof nl], `nl ${key}`).toBeTruthy();
      expect(fr[key as keyof typeof fr], `fr ${key}`).toBeTruthy();
    }
  });

  it("are shown in the language, and a name a business typed is shown as it is", async () => {
    vi.resetModules();
    vi.stubGlobal("navigator", { languages: ["fr"] });
    const i18n = await import("../src/i18n");
    await i18n.startLanguage("test", { "./locales/fr/x.json": async () => ({}) });
    const names = await import("../src/built-in-names");
    expect(names.allergenName("milk", "Milk")).toBe("Lait");
    expect(names.allergenName("unknown", "Something")).toBe("Something");
    expect(names.wasteName("Expired")).toBe("Périmé");
    expect(names.wasteName("Fell off the truck")).toBe("Fell off the truck");
    expect(names.departmentName({ id: "foh", name: "Front of house" })).toBe("Salle");
    expect(names.departmentName({ id: "foh", name: "Bar" })).toBe("Bar");
    vi.unstubAllGlobals();
  });
});
