import { describe, expect, it } from "vitest";
import { readScaleLabel } from "../src/index.ts";

const withCheck = (body12: string) => {
  let s = 0;
  for (let i = 0; i < 12; i++) s += Number(body12[i]) * (i % 2 ? 3 : 1);
  return body12 + String((10 - (s % 10)) % 10);
};

describe("a label scale's code", () => {
  it("gives the product part and the weight in grams", () => {
    expect(readScaleLabel(withCheck("212345601250"), { valueDigits: 5 })).toEqual({ key: "2123456", grams: 1250 });
    expect(readScaleLabel(withCheck("212345601250"), { valueDigits: 4 })).toEqual({ key: "21234560", grams: 1250 });
  });
  it("refuses what is not a label", () => {
    const f = { valueDigits: 5 } as const;
    const good = withCheck("212345601250");
    expect(readScaleLabel(good.slice(0, 12) + String((Number(good[12]) + 1) % 10), f)).toBeNull();
    expect(readScaleLabel(withCheck("112345601250"), f)).toBeNull();
    expect(readScaleLabel(withCheck("212345600000"), f)).toBeNull();
    expect(readScaleLabel("2123456", f)).toBeNull();
    expect(readScaleLabel("21234560125a0", f)).toBeNull();
  });
});
