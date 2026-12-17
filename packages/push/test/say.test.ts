import { describe, expect, it } from "vitest";
import { dayIn, pushTexts, S, sayText } from "../src/index.ts";

const holes = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort().join(" ");

describe("notifications in the person's language", () => {
  it("writes English from the message itself, with its values and days", () => {
    expect(sayText("en", S("{{count}} new shifts", { count: 2 }))).toBe("2 new shifts");
    expect(
      sayText(
        "en",
        S("{{parts}}. {{when}}.", {
          parts: [S("1 new shift"), S("{{count}} shifts taken off", { count: 3 })],
          when: S("{{date1}}", { date1: "2026-12-16" }),
        }),
      ),
    ).toBe("1 new shift, 3 shifts taken off. Wed 16 Dec.");
  });
  it("writes Dutch where a text exists and English where it does not", () => {
    expect(sayText("nl", S("{{name}} said no to your shift of {{date}}.", { name: "Sam", date: "2026-12-16" }))).toContain("Sam zei nee");
    expect(dayIn("nl", "2026-12-16")).toMatch(/16/);
    expect(sayText("nl", S("A text nobody translated {{x}}", { x: 1 }))).toBe("A text nobody translated 1");
    expect(sayText("de", S("1 new shift"))).toBe("1 new shift");
  });
  it("writes French", () => {
    expect(sayText("fr", S("{{name}} said no to your shift of {{date}}.", { name: "Sam", date: "2026-12-16" }))).toContain("Sam a dit non");
    expect(sayText("fr", S("A text nobody translated {{x}}", { x: 1 }))).toBe("A text nobody translated 1");
  });
  it("keeps the values of the English text in every Dutch and French text", () => {
    for (const language of ["nl", "fr"])
      for (const [key, text] of Object.entries(pushTexts(language))) expect(holes(text), `${language}: ${key}`).toBe(holes(key));
  });
});
