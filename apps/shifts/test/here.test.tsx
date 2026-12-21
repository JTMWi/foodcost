import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MyClock } from "../src/clocking.ts";
import { forgetPlace, keptCode, keptTag, takeGo, takePlaceLink } from "../src/here.ts";
import { ClockCard } from "../src/screens/ClockCard.tsx";
import { fakeServer } from "./server.ts";

/* Own-device clock-in (ADR 0029, phase 4): what the clock card asks for, what it sends, and the links from a screen and a tag. */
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
  sites: [
    { id: "site-main-1", name: "Main", place: { own: "place", circle: false, code: false, tag: false, ip: false, ...place } as never },
  ],
  openTasks: 0,
  canClock: true,
});
const posted = (server: ReturnType<typeof fakeServer>) =>
  server.sent("/kitchen/my/clock").find((c) => c.method === "POST")!.body as Record<string, unknown>;

describe("links from a screen and a tag", () => {
  it("keeps the code of a screen's square code, and goes on to My shifts", () => {
    window.location.hash = "#here/482913";
    expect(takePlaceLink(1000)).toBe(true);
    expect(window.location.hash).toBe("#my");
    expect(keptCode(2000)).toBe("482913");
    expect(keptCode(1000 + 3 * 60_000 + 1)).toBe("");
  });
  it("keeps a tag for its own site only, for half an hour", () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    expect(takePlaceLink(1000)).toBe(true);
    expect(keptTag("site-main-1", 2000)).toBe("AbCdEfGh12345678");
    expect(keptTag("other-site", 2000)).toBeNull();
    expect(keptTag("site-main-1", 1000 + 31 * 60_000)).toBeNull();
    forgetPlace();
    expect(keptTag("site-main-1", 2000)).toBeNull();
  });
  it("leaves every other address alone, and refuses a code that is not six digits", () => {
    for (const h of ["#my", "#here/12", "#here/12345a", "#tag/x.y", ""]) {
      window.location.hash = h;
      expect(takePlaceLink()).toBe(false);
    }
  });
});

describe("the clock card at a site with place rules", () => {
  it("asks for no code and no position where the site asks for nothing", async () => {
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: card({ own: "anywhere" }) },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    expect(screen.queryByLabelText("Code from the screen at the site")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: "Clock in" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(posted(server)).not.toHaveProperty("place");
  });

  it("shows a code field filled from the screen's link, and sends it", async () => {
    window.location.hash = "#here/482913";
    takePlaceLink();
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: card({ code: true }) },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    const field = (await screen.findByLabelText("Code from the screen at the site")) as HTMLInputElement;
    expect(field.value).toBe("482913");
    fireEvent.change(field, { target: { value: "111222" } });
    fireEvent.click(screen.getByRole("button", { name: "Clock in" }));
    await waitFor(() => expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(true));
    expect(posted(server).place).toEqual({ code: "111222" });
  });

  it("sends a kept tag with its site, and says it was read", async () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    takePlaceLink();
    takeGo(); // the tap's own go-ahead is used up, so only the button sends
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

  it("clocks in by itself, once, on a tap of the tag", async () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    takePlaceLink();
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: card({ tag: true }) },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    await waitFor(() => expect(server.sent("/kitchen/my/clock").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(posted(server)).toMatchObject({
      action: "in",
      siteId: "site-main-1",
      place: { tag: "AbCdEfGh12345678", tagSite: "site-main-1" },
    });
    expect(takeGo()).toBeNull();
  });

  it("clocks out on a tap when in for a while, and asks about open tasks first", async () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    takePlaceLink();
    const data = card({ tag: true });
    data.status = { ...data.status!, status: "in", since: Date.now() - 3 * 3_600_000, siteId: "site-main-1" };
    data.openTasks = 2;
    const server = fakeServer({
      "GET /kitchen/my/clock": { body: data },
      "POST /kitchen/my/clock": { body: { status: {} } },
    });
    render(<ClockCard />);
    expect(await screen.findByText("You have 2 tasks still open today. Were they done?")).toBeTruthy();
    expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Not yet. Clock out" }));
    await waitFor(() => expect(posted(server)).toMatchObject({ action: "out", tasksDone: false }));
  });

  it("does not undo a clock-in made a moment ago by a second tap", async () => {
    window.location.hash = "#tag/site-main-1.AbCdEfGh12345678";
    takePlaceLink();
    const data = card({ tag: true });
    data.status = { ...data.status!, status: "in", since: Date.now() - 20_000, siteId: "site-main-1" };
    const server = fakeServer({ "GET /kitchen/my/clock": { body: data }, "POST /kitchen/my/clock": { body: { status: {} } } });
    render(<ClockCard />);
    expect(await screen.findByText(/You clocked in a moment ago/)).toBeTruthy();
    expect(server.sent("/kitchen/my/clock").some((c) => c.method === "POST")).toBe(false);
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
