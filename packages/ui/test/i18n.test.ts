import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Texts from "../src/i18n";

/* The language is chosen once, when the app opens: each test opens it afresh. */
const open = async (): Promise<typeof Texts> => {
  vi.resetModules();
  return import("../src/i18n");
};
const english = {
  "stock.title": "Stock",
  "stock.count_one": "{{count}} count kept on this phone.",
  "stock.count_other": "{{count}} counts kept on this phone.",
  "stock.putIn": "{{what}} put in {{where}}.",
  "stock.onlyEnglish": "Not translated yet",
};
const dutch = {
  "stock.title": "Voorraad",
  "stock.count_one": "{{count}} telling op deze telefoon bewaard.",
  "stock.count_other": "{{count}} tellingen op deze telefoon bewaard.",
  "stock.putIn": "{{what}} in {{where}} gezet.",
};
const browserSpeaks = (...languages: string[]) => vi.stubGlobal("navigator", { languages });
const files = (fetched: string[] = []) => ({
  "./locales/nl/stock.json": async () => {
    fetched.push("nl");
    return dutch;
  },
  "./locales/fr/stock.json": async () => {
    fetched.push("fr");
    return { "stock.title": "Stock (fr)" };
  },
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the words on the screens", () => {
  it("fills in values and picks one or many by the count", async () => {
    const { textsOf } = await open();
    const t = textsOf("app", english);
    expect(t("stock.title")).toBe("Stock");
    expect(t("stock.putIn", { what: "2 bags Flour", where: "Dry store" })).toBe("2 bags Flour put in Dry store.");
    expect(t("stock.count", { count: 1 })).toBe("1 count kept on this phone.");
    expect(t("stock.count", { count: 3 })).toBe("3 counts kept on this phone.");
    expect(t("stock.count", { count: 0 })).toBe("0 counts kept on this phone.");
  });

  it("does not escape what React will escape itself", async () => {
    const { textsOf } = await open();
    const t = textsOf("app", english);
    expect(t("stock.putIn", { what: "Salt & pepper <fine>", where: "Chef's shelf" })).toBe("Salt & pepper <fine> put in Chef's shelf.");
  });

  it("stays in English, and fetches nothing, when the browser asks for a language we don't have", async () => {
    browserSpeaks("de-DE", "en-GB");
    const fetched: string[] = [];
    const { textsOf, startLanguage, language } = await open();
    const t = textsOf("app", english);
    await startLanguage("app", files(fetched));
    expect(language()).toBe("en");
    expect(fetched).toEqual([]);
    expect(t("stock.title")).toBe("Stock");
  });

  it("uses the browser's language when there is a folder for it, and only fetches that one", async () => {
    browserSpeaks("nl-BE", "fr");
    const fetched: string[] = [];
    const { textsOf, startLanguage, language } = await open();
    const t = textsOf("app", english);
    await startLanguage("app", files(fetched));
    expect(language()).toBe("nl");
    expect(fetched).toEqual(["nl"]);
    expect(t("stock.title")).toBe("Voorraad");
    expect(t("stock.count", { count: 1 })).toBe("1 telling op deze telefoon bewaard.");
    expect(t("stock.count", { count: 2 })).toBe("2 tellingen op deze telefoon bewaard.");
    expect(t("stock.putIn", { what: "2 zakken bloem", where: "Droge opslag" })).toBe("2 zakken bloem in Droge opslag gezet.");
  });

  it("shows English for a text the chosen language doesn't have yet", async () => {
    browserSpeaks("nl");
    const { textsOf, startLanguage } = await open();
    const t = textsOf("app", english);
    await startLanguage("app", files());
    expect(t("stock.onlyEnglish")).toBe("Not translated yet");
  });

  it("stays in English when the language's file can't be fetched", async () => {
    browserSpeaks("nl");
    const { textsOf, startLanguage, language } = await open();
    const t = textsOf("app", english);
    await startLanguage("app", {
      "./locales/nl/stock.json": async () => {
        throw new Error("no signal");
      },
    });
    expect(language()).toBe("en");
    expect(t("stock.title")).toBe("Stock");
  });

  it("picks this device's choice before the browser's languages", async () => {
    const { pickLanguage } = await open();
    expect(pickLanguage(["en", "nl", "fr"], ["fr-BE", "nl"])).toBe("fr");
    expect(pickLanguage(["en", "nl"], ["pt-BR"])).toBe("en");
    vi.stubGlobal("localStorage", { getItem: () => "nl" });
    expect(pickLanguage(["en", "nl", "fr"], ["fr-BE"])).toBe("nl");
    // A choice for a language that has since been taken away falls through.
    vi.stubGlobal("localStorage", { getItem: () => "xx" });
    expect(pickLanguage(["en", "nl", "fr"], ["fr-BE"])).toBe("fr");
  });
});

describe("unit names", () => {
  it("shows a piece for the stored value `each`, and any other unit as it is", async () => {
    const { unitShort, unitName } = await open();
    await import("../src/texts");
    expect(unitShort("each")).toBe("pc.");
    expect(unitName("each", 1)).toBe("piece");
    expect(unitName("each", 3)).toBe("pieces");
    expect(unitShort("kg")).toBe("kg");
    expect(unitName("g", 2)).toBe("grams");
    expect(unitShort("pinch")).toBe("pinch");
    expect(unitName("pinch", 2)).toBe("pinch");
  });

  it("lets a language give only the units that differ, the rest stay as in English", async () => {
    browserSpeaks("nl-BE");
    const { unitShort, unitName, startLanguage } = await open();
    await import("../src/texts");
    await startLanguage("app", files());
    expect(unitShort("each")).toBe("st");
    expect(unitName("each", 1)).toBe("stuk");
    expect(unitName("each", 4)).toBe("stuks");
    expect(unitShort("tbsp")).toBe("el");
    expect(unitShort("kg")).toBe("kg");
    expect(unitName("kg", 2)).toBe("kilograms");
  });
});

describe("the choice of language and dates", () => {
  it("lists English and the languages that have files", async () => {
    browserSpeaks("en");
    const { startLanguage, availableLanguages, languageName } = await open();
    await startLanguage("stock", files());
    expect(availableLanguages()).toEqual(["en", "nl", "fr"]);
    expect(languageName("nl")).toBe("Nederlands");
    expect(languageName("fr")).toBe("Français");
  });
  it("writes dates in the app's language, and by the browser while it is English", async () => {
    browserSpeaks("nl");
    const dates = await import("../src/dates");
    const { startLanguage } = await open();
    expect(dates.dateLocale()).toBeUndefined();
    vi.resetModules();
    const again = await import("../src/i18n");
    const datesAgain = await import("../src/dates");
    await again.startLanguage("stock", files());
    expect(datesAgain.dateLocale()).toBe("nl");
    void startLanguage;
  });
});
