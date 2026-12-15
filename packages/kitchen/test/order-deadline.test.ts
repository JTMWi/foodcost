import { describe, expect, it } from "vitest";
import { localMoment, nextOrderDeadline } from "../src/order-deadline.ts";

/* The next moment to order, worked out by hand on the Brussels clock (UTC+1 in December, UTC+2 in July). */
const ZONE = "Europe/Brussels";
const at = (iso: string) => Date.parse(iso);

describe("nextOrderDeadline", () => {
  it("has nothing to say for a supplier without a deadline in numbers", () => {
    expect(
      nextOrderDeadline({ deliveryDays: ["thu"], orderDaysBefore: null, orderByTime: null }, at("2026-12-15T12:00:00Z"), ZONE),
    ).toBeNull();
  });

  it("finds the day before the next delivery day, at the supplier's time", () => {
    // Tuesday 15 December 2026, 13:00 in Brussels. Deliveries on Monday and Thursday, order the day before by 14:00:
    // Thursday 17th is next, so Wednesday 16th at 14:00 there, which is 13:00 UTC.
    const d = nextOrderDeadline(
      { deliveryDays: ["mon", "thu"], orderDaysBefore: 1, orderByTime: "14:00" },
      at("2026-12-15T12:00:00Z"),
      ZONE,
    );
    expect(d).toEqual({ at: at("2026-12-16T13:00:00Z"), orderDay: "2026-12-16", time: "14:00", deliveryDay: "2026-12-17", today: false });
  });

  it("moves on to the delivery after once the time has passed", () => {
    // Wednesday 16th, 14:01 in Brussels: too late for Thursday. Next is Monday 21st, so Sunday 20th at 14:00.
    const d = nextOrderDeadline(
      { deliveryDays: ["mon", "thu"], orderDaysBefore: 1, orderByTime: "14:00" },
      at("2026-12-16T13:01:00Z"),
      ZONE,
    );
    expect(d).toMatchObject({ orderDay: "2026-12-20", deliveryDay: "2026-12-21", at: at("2026-12-20T13:00:00Z") });
  });

  it("says today while the deadline is still to come today", () => {
    const d = nextOrderDeadline(
      { deliveryDays: ["mon", "thu"], orderDaysBefore: 1, orderByTime: "14:00" },
      at("2026-12-16T08:00:00Z"),
      ZONE,
    );
    expect(d).toMatchObject({ today: true, orderDay: "2026-12-16", deliveryDay: "2026-12-17" });
  });

  it("takes the whole day when no time is given, and every day when no delivery day is", () => {
    // Only "2 days before": every day is a delivery day, so the order for Thursday 17th is due on Tuesday 15th until midnight there (23:00 UTC).
    const d = nextOrderDeadline({ deliveryDays: [], orderDaysBefore: 2, orderByTime: null }, at("2026-12-15T12:00:00Z"), ZONE);
    expect(d).toEqual({ at: at("2026-12-15T23:00:00Z"), orderDay: "2026-12-15", time: null, deliveryDay: "2026-12-17", today: true });
    // Only a time: the same day, every day.
    expect(
      nextOrderDeadline({ deliveryDays: [], orderDaysBefore: null, orderByTime: "09:30" }, at("2026-12-15T12:00:00Z"), ZONE),
    ).toMatchObject({
      orderDay: "2026-12-16",
      deliveryDay: "2026-12-16",
      at: at("2026-12-16T08:30:00Z"),
    });
  });

  it("keeps the wall clock in summer and across the clock change", () => {
    expect(localMoment("2026-07-01", 14 * 60, ZONE)).toBe(at("2026-07-01T12:00:00Z"));
    // The clocks go back on Sunday 25 October 2026: Monday 08:00 there is 07:00 UTC.
    expect(localMoment("2026-10-26", 8 * 60, ZONE)).toBe(at("2026-10-26T07:00:00Z"));
    expect(localMoment("2026-10-24", 8 * 60, ZONE)).toBe(at("2026-10-24T06:00:00Z"));
  });
});
