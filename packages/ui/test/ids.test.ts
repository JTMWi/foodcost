import { describe, expect, it } from "vitest";
import { newId } from "../src/ids";

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("newId", () => {
  it("uses the browser's own UUID when there is one", () => {
    expect(newId({ randomUUID: () => "11111111-1111-4111-8111-111111111111", getRandomValues: (a) => a })).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("builds a version 4 UUID from random bytes on plain http, where randomUUID is missing", () => {
    // Bytes 0..15: the version and variant bits are forced, the rest is kept as given.
    const source = { getRandomValues: (a: Uint8Array) => a.map((_, i) => i) };
    expect(newId(source)).toBe("00010203-0405-4607-8809-0a0b0c0d0e0f");
    expect(newId(source)).toMatch(UUID_V4);
  });

  it("gives a different id each time with a real random source", () => {
    const real = { getRandomValues: (a: Uint8Array<ArrayBuffer>) => globalThis.crypto.getRandomValues(a) };
    const ids = new Set(Array.from({ length: 200 }, () => newId(real)));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });
});
