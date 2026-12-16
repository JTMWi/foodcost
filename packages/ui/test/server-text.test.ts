import { describe, expect, it } from "vitest";
import { serverText } from "../src/index.ts";
import en from "../src/server-texts/en.json";
import nl from "../src/server-texts/nl.json";

describe("server messages in the app's language", () => {
  it("leaves English as it is", () => {
    expect(serverText("That password is wrong.")).toBe("That password is wrong.");
  });
  it("keeps only sentences the server can send", () => {
    for (const key of Object.keys(nl)) expect(Object.keys(en)).toContain(key);
  });
});
