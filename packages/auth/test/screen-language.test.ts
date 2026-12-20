import { describe, expect, it } from "vitest";
import { cleanConfig } from "../src/devices.ts";

describe("the language of a screen", () => {
  it("keeps a language the apps have, in every mode, and nothing else", () => {
    for (const mode of ["menu", "kitchen", "prep", "display", "clock", "other", "pictures"] as const) {
      expect(cleanConfig(mode, { language: "fr" }).language, mode).toBe("fr");
      expect(cleanConfig(mode, { language: "de" }).language, mode).toBeNull();
      expect(cleanConfig(mode, {}).language, mode).toBeNull();
    }
  });
});
