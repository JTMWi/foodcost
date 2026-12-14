import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyClock } from "../src/clocking.ts";
import { forgetPlace, keptTag, takePlaceLink } from "../src/here.ts";
import { ClockCard } from "../src/screens/ClockCard.tsx";
import { fakeServer } from "./server.ts";

/* Own-device clock-in (ADR 0029, phase 4): what the clock card asks for, what it sends, and the link from a tag. */
beforeEach(() => {
  sessionStorage.clear();
  window.location.hash = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const card = (place: object): MyClock => ({
  me: { id: "p1", name: "Ann" },
  status: { status: "out", since: null, siteId: null, shiftId: null, day: null, workedMin: 0, todayMin: 0, forgotten: false },
  sites: [{ id: "site-main-1", name: "Main", place: { own: "place", circle: false, tag: false, ip: false, ...place } as never }],
  openTasks: 0,
  canClock: true,
});
const posted = (server: ReturnType<typeof fakeServer>) =>
  server.sent("/kitchen/my/clock").find((c) => c.method === "POST")!.body as Record<string, unknown>;

describe("the link from a tag", () => {
  it("keeps a tag for its own site only, for half an hour", () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    expect(takePlaceLink(1000)).toBe(true);
    expect(keptTag("site-main-1", 2000)).toBe("AbCdEfGh12345678");
    expect(keptTag("other-site", 2000)).toBeNull();
    expect(keptTag("site-main-1", 1000 + 31 * 60_000)).toBeNull();
    forgetPlace();
    expect(keptTag("site-main-1", 2000)).toBeNull();
  });
  it("leaves every other address alone, the old link from a screen's code too", () => {
    for (const h of ["#my", "#here/482913", "#tag/x.y", ""]) {
      window.location.hash = h;
      expect(takePlaceLink()).toBe(false);
    }
  });
});

describe("the clock card at a site with place rules", () => {
  it("asks for no position where the site asks for nothing", async () => {
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: card({ own: "anywhere" }) },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Clock in" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(posted(server)).not.toHaveProperty("place");
  });

  it("sends a kept tag with its site, and says it was read", async () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    takePlaceLink();
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: card({ tag: true }) },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    expect(await screen.findByText("Door tag read. Tap Clock in.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clock in" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(posted(server).place).toEqual({ tag: "AbCdEfGh12345678", tagSite: "site-main-1" });
  });

  it("reads the position once at the tap where the circle is used, and sends it only then", async () => {
    const getCurrentPosition = vi.fn((ok: (p: unknown) => void) => ok({ coords: { latitude: 50.85, longitude: 4.35 } }));
    vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition } });
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: card({ circle: true }) },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    await screen.findByRole("button", { name: "Clock in" });
    expect(getCurrentPosition).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Clock in" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(posted(server).place).toEqual({ lat: 50.85, lng: 4.35 });
  });

  it("still sends the tap when the position is refused, and shows the server's plain words", async () => {
    const getCurrentPosition = vi.fn((_ok: unknown, no: () => void) => no());
    vi.stubGlobal("navigator", { ...navigator, geolocation: { getCurrentPosition } });
    fakeServer({
      "GET /kitchen/my/clock": { body: card({ circle: true }) },
      "POST /kitchen/my/clock": {
        status: 400,
        body: {
          error: "You don't seem to be at the site. Please allow your location while you are at the site, then try again.",
          field: "place",
        },
      },
    });
    render(<ClockCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Clock in" }));
    expect(await screen.findByText(/You don't seem to be at the site/)).toBeTruthy();
  });
});

describe("what a manager is shown", () => {
  it("marks a clock-in from outside the site on the day board and on the person's day", async () => {
    const { ClockBoard } = await import("../src/screens/Clock.tsx");
    const row = {
      staffId: "p1",
      name: "Ann",
      siteId: "s1",
      shift: null,
      status: "in",
      since: Date.now(),
      workedMin: 5,
      stillIn: false,
      fromDay: null,
      noShift: true,
      absence: null,
      events: [{ id: "e1", type: "clock.in", at: Date.now(), corrected: false, source: "phone", outside: true }],
    };
    fakeServer({
      "GET /kitchen/clock/board": { body: { day: "2027-01-04", rows: [row] } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
    });
    render(<ClockBoard day="2027-01-04" go={() => {}} />);
    expect(await screen.findByText(/Clocked in from outside the site/)).toBeTruthy();
  });
});
