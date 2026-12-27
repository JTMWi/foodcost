// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cachedStart, forgetStart, rememberStart } from "../src/start-cache.ts";

afterEach(() => sessionStorage.clear());

describe("the last start of an app, kept for the tab", () => {
  it("gives back what one app kept, and nothing for another", () => {
    rememberStart("shifts", { me: "a" });
    expect(cachedStart("shifts")).toEqual({ me: "a" });
    expect(cachedStart("admin")).toBeNull();
  });

  it("forgets every app's start at once, and leaves other keys alone", () => {
    rememberStart("web", 1);
    rememberStart("admin", 2);
    sessionStorage.setItem("other", "x");
    forgetStart();
    expect(cachedStart("web")).toBeNull();
    expect(cachedStart("admin")).toBeNull();
    expect(sessionStorage.getItem("other")).toBe("x");
  });

  it("treats a damaged entry as nothing", () => {
    sessionStorage.setItem("fc.start.web", "{not json");
    expect(cachedStart("web")).toBeNull();
  });
});
