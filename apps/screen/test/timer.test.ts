import { describe, expect, it } from "vitest";
import { othersOf, ownLeft, type TimedLine } from "../src/modes/timer.ts";

/* The line for the other stations and its timer, worked out by hand. Times are minutes after the order was booked. */
const min = (n: number) => n * 60_000;
const line = (name: string, extra: Partial<TimedLine>): TimedLine => ({
  name,
  qty: 1,
  course: "main",
  plateMinutes: null,
  acceptedAt: null,
  doneAt: null,
  own: false,
  ...extra,
});

describe("the line for the other stations", () => {
  const penne = line("Penne", { own: true, plateMinutes: 12 });
  it("names only dishes of the same course as this display's open dishes", () => {
    const got = othersOf([penne, line("Steak", {}), line("Tiramisu", { course: "dessert" }), line("Bread", { course: null })], 0);
    expect(got.lines.map((l) => l.name)).toEqual(["Steak"]);
    // Once the display's main course is done and only its dessert is open, the line follows.
    const later = othersOf(
      [{ ...penne, doneAt: 5 }, line("Ice", { own: true, course: "dessert" }), line("Steak", {}), line("Tiramisu", { course: "dessert" })],
      0,
    );
    expect(later.lines.map((l) => l.name)).toEqual(["Tiramisu"]);
    // Dishes without a course go together; a dish another station finished is left out.
    const loose = othersOf(
      [line("Soup", { own: true, course: null }), line("Bread", { course: null }), line("Dip", { course: null, doneAt: 9 })],
      0,
    );
    expect(loose.lines.map((l) => l.name)).toEqual(["Bread"]);
  });

  it("has no bar without minutes to plate, a full one until a station accepts, and empties from the longest dish", () => {
    expect(othersOf([penne, line("Steak", {})], min(3))).toMatchObject({ state: "none", fraction: 0 });
    expect(othersOf([penne, line("Steak", { plateMinutes: 20 })], min(3))).toMatchObject({ state: "waiting", fraction: 1 });
    // Steak: 20 minutes, accepted at minute 2, so ready at 22. Fish: 10 minutes, accepted at 4, ready at 14. The steak decides.
    const lines = [penne, line("Steak", { plateMinutes: 20, acceptedAt: min(2) }), line("Fish", { plateMinutes: 10, acceptedAt: min(4) })];
    expect(othersOf(lines, min(2))).toMatchObject({ state: "running", minutesLeft: 20, fraction: 1 });
    expect(othersOf(lines, min(12))).toMatchObject({ state: "running", minutesLeft: 10, fraction: 0.5 });
    expect(othersOf(lines, min(21.5))).toMatchObject({ state: "running", minutesLeft: 1 });
    expect(othersOf(lines, min(22))).toMatchObject({ state: "late", minutesLeft: 0, fraction: 0 });
    // When the steak is done the fish is what is left: ready at 14, of its own 10 minutes.
    const fishOnly = [penne, { ...lines[1]!, doneAt: min(9) }, lines[2]!];
    expect(othersOf(fishOnly, min(9))).toMatchObject({ state: "running", minutesLeft: 5, fraction: 0.5 });
  });

  it("gives a display's own dish its minutes left from the accept", () => {
    expect(ownLeft(penne, min(1))).toBeNull();
    expect(ownLeft({ ...penne, acceptedAt: min(1) }, min(4))).toBe(9);
    expect(ownLeft({ ...penne, acceptedAt: min(1) }, min(15))).toBe(-2);
    expect(ownLeft({ ...penne, acceptedAt: min(1), doneAt: min(5) }, min(6))).toBeNull();
    expect(ownLeft({ ...penne, plateMinutes: null, acceptedAt: min(1) }, min(4))).toBeNull();
  });
});

describe("extra wait and out of stock", () => {
  it("counts the wait the kitchen added to a dish, and leaves an out-of-stock dish out", () => {
    const penne = line("Penne", { own: true, plateMinutes: 12, acceptedAt: 0 });
    // The steak takes 20 minutes and got 10 more: 30 minutes from its accept. After 15, half the bar is left.
    const steak = line("Steak", { plateMinutes: 20, extraMinutes: 10, acceptedAt: 0 });
    const got = othersOf([penne, steak], min(15));
    expect([got.state, got.minutesLeft, got.fraction]).toEqual(["running", 15, 0.5]);
    // A dish with no minutes to plate of its own still counts the wait it was given.
    expect(ownLeft(line("Soup", { own: true, extraMinutes: 5, acceptedAt: 0 }), min(2))).toBe(3);
    expect(ownLeft({ ...penne, extraMinutes: 5 }, min(10))).toBe(7);
    // Out of stock: it is not made any more, so nobody waits for it.
    const out = othersOf([penne, { ...steak, outAt: 1 }], min(15));
    expect([out.lines.length, out.state]).toEqual([0, "none"]);
    expect(ownLeft({ ...penne, outAt: 1 }, min(1))).toBeNull();
  });
});
