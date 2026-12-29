import { describe, expect, it } from "vitest";
import { movedTo } from "../src/drag-rows";

describe("movedTo", () => {
  it("puts a row at a place and shifts the rows between", () => {
    expect(movedTo(["a", "b", "c", "d"], "a", 2)).toEqual(["b", "c", "a", "d"]);
    expect(movedTo(["a", "b", "c", "d"], "d", 0)).toEqual(["d", "a", "b", "c"]);
  });
  it("leaves the list as it is for the same place, a place outside it or a row it does not hold", () => {
    expect(movedTo(["a", "b"], "a", 0)).toEqual(["a", "b"]);
    expect(movedTo(["a", "b"], "a", 2)).toEqual(["a", "b"]);
    expect(movedTo(["a", "b"], "a", -1)).toEqual(["a", "b"]);
    expect(movedTo(["a", "b"], "z", 1)).toEqual(["a", "b"]);
  });
});
