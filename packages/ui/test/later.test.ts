import { afterEach, describe, expect, it, vi } from "vitest";
import { later, preloadScreens } from "../src/later.ts";

describe("preloading screens", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("fetches every screen made with later, one at a time, once the page is idle, and goes on after a failure", async () => {
    const calls: string[] = [];
    const idle: Array<() => void> = [];
    vi.stubGlobal("requestIdleCallback", (run: () => void) => idle.push(run));
    later(async () => {
      calls.push("a");
      return () => null;
    });
    later(async () => {
      calls.push("b");
      throw new Error("offline");
    });
    later(async () => {
      calls.push("c");
      return () => null;
    });
    preloadScreens();
    expect(calls).toEqual([]);
    for (let i = 0; i < 6 && idle.length; i++) {
      idle.shift()!();
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(calls).toEqual(["a", "b", "c"]);
  });
});
