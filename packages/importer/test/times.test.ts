import { describe, expect, it } from "vitest";
import { durationMinutes, OVERNIGHT_MIN, recipeTimes, waitInStep } from "../src/times.ts";

/* Cases worked by hand. */
describe("durations", () => {
  it("reads schema.org durations and plain words", () => {
    expect(durationMinutes("PT20M")).toBe(20);
    expect(durationMinutes("PT1H30M")).toBe(90);
    expect(durationMinutes("P1DT2H")).toBe(1560);
    expect(durationMinutes("PT45S")).toBe(1); // 0.75 min rounds to 1
    expect(durationMinutes("1 hour 30 minutes")).toBe(90);
    expect(durationMinutes("90 min")).toBe(90);
    expect(durationMinutes("1,5 hours")).toBe(90);
  });
  it("is null for what is not a duration", () => {
    for (const v of ["", "soon", "P", "PT", null, undefined, 5, "0 minutes"]) expect(durationMinutes(v), String(v)).toBeNull();
  });
  it("says what the total leaves for waiting, only when all three are given", () => {
    expect(recipeTimes({ prepTime: "PT20M", cookTime: "PT30M", totalTime: "PT2H" })).toEqual({
      prepMin: 20,
      cookMin: 30,
      totalMin: 120,
      waitingMin: 70,
    });
    expect(recipeTimes({ prepTime: "PT20M", totalTime: "PT2H" })).toMatchObject({ waitingMin: null });
    expect(recipeTimes({ prepTime: "PT20M", cookTime: "PT30M", totalTime: "PT45M" })).toMatchObject({ waitingMin: null });
    expect(recipeTimes({})).toBeNull();
  });
});

describe("waiting in a step", () => {
  it("reads resting, rising, chilling and baking", () => {
    expect(waitInStep("Cover and let rest for 30 minutes.")).toEqual({ restMin: 30, phrase: "let rest for 30 minutes" });
    expect(waitInStep("Leave the dough to rise for 1 hour.")?.restMin).toBe(60);
    expect(waitInStep("Chill in the fridge for at least 2 hours.")?.restMin).toBe(120);
    expect(waitInStep("Bake for 25 minutes until golden.")?.restMin).toBe(25);
    expect(waitInStep("Marinate for 1.5 hours")?.restMin).toBe(90);
  });
  it("takes the shorter end of a range and adds waits in one step", () => {
    expect(waitInStep("Rest 30-45 minutes.")?.restMin).toBe(30);
    expect(waitInStep("Bake for 20 minutes, then let it stand for 10 minutes.")?.restMin).toBe(30);
  });
  it("guesses 12 hours for overnight, and says so by the words it used", () => {
    expect(waitInStep("Refrigerate overnight.")).toEqual({ restMin: OVERNIGHT_MIN, phrase: "overnight" });
  });
  it("does not count work as waiting", () => {
    expect(waitInStep("Stir for 10 minutes until smooth.")).toBeNull();
    expect(waitInStep("Cook the onions for 5 minutes.")).toBeNull();
    expect(waitInStep("Mix the flour and water.")).toBeNull();
  });
});
