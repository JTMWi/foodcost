import { describe, expect, it } from "vitest";
import { minutesFromHandsOn } from "../src/index.ts";

/* A task made from a recipe takes the hands-on minutes plus 10 %, rounded up; waiting is not work. */
describe("minutes of a task made from a recipe", () => {
  it("adds 10 % to the hands-on minutes and rounds up, worked by hand", () => {
    expect(minutesFromHandsOn(10)).toBe(11); // 10 x 1.1 = 11 exactly, not 12 by float error
    expect(minutesFromHandsOn(15)).toBe(17); // 16.5
    expect(minutesFromHandsOn(20)).toBe(22);
    expect(minutesFromHandsOn(1)).toBe(2); // 1.1
    expect(minutesFromHandsOn(30)).toBe(33);
    expect(minutesFromHandsOn(5000)).toBe(1440); // a task is at most a day
  });
  it("is nothing when no step says how long it takes by hand", () => {
    expect(minutesFromHandsOn(0)).toBeNull();
    expect(minutesFromHandsOn(-3)).toBeNull();
  });
});
