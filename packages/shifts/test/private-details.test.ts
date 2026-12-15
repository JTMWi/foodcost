import { describe, expect, it } from "vitest";
import { cleanAddress, cleanIban } from "../src/private-details.ts";

describe("a bank account and an address", () => {
  it("accepts an IBAN with spaces and lower case, and keeps it as one string", () => {
    expect(cleanIban("be68 5390 0754 7034")).toBe("BE68539007547034");
    // A Dutch and a German example from the IBAN registry.
    expect(cleanIban("NL91 ABNA 0417 1643 00")).toBe("NL91ABNA0417164300");
    expect(cleanIban("DE89 3704 0044 0532 0130 00")).toBe("DE89370400440532013000");
  });

  it("refuses a wrong check, a wrong Belgian length and things that are not an IBAN", () => {
    expect(() => cleanIban("BE68 5390 0754 7035")).toThrow(/check digits/);
    expect(() => cleanIban("BE68 5390 0754 70")).toThrow(/not an IBAN/);
    expect(() => cleanIban("12345")).toThrow(/not an IBAN/);
    expect(() => cleanIban(42)).toThrow(/not an IBAN/);
  });

  it("needs street, postal code and city, defaults the country and limits the length", () => {
    expect(cleanAddress({ street: " Rue 1 ", postalCode: "1000", city: "Brussels" })).toEqual({
      street: "Rue 1",
      postalCode: "1000",
      city: "Brussels",
      country: "Belgium",
    });
    expect(() => cleanAddress({ street: "Rue 1", postalCode: "", city: "Brussels" })).toThrow(/postal code/);
    expect(() => cleanAddress({ street: "x".repeat(121), postalCode: "1", city: "c" })).toThrow(/at most 120/);
    expect(() => cleanAddress(null)).toThrow(/street/);
  });
});
