import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { liveTemplate, rememberTemplates, setInstall, SIDEBAR_FOLD, standardTemplate } from "@foodcost/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { today } from "../src/days.ts";
import { fakeServer } from "./server.ts";

/* What each role gets from the app, and what it is called in an install that only plans shifts. */
const me = (role: string) => ({ user: { id: "u1", name: "Ana" }, activeCompany: { id: "co1", name: "Bistro", role, currency: "EUR" } });
const lists = {
  "GET /kitchen/people": { body: { people: [{ id: "p1" }, { id: "p2" }, { id: "p3" }] } },
  "GET /kitchen/positions": { body: [{ id: "a" }, { id: "b" }] },
  "GET /kitchen/sites": { body: [{ id: "s1" }] },
};

beforeEach(() => {
  window.location.hash = "";
  setInstall({ productName: "Foodcost", startApp: "kitchen" });
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the shift planning app", () => {
  it("shows an owner what is set up, and the way back to food costing", async () => {
    fakeServer({
      "GET /me": { body: me("owner") },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true, tasks: true } },
      ...lists,
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Overview" })).toBeTruthy();
    // 3 people, 2 positions, 1 site.
    const main = within(screen.getByRole("main"));
    await waitFor(() => expect(main.getByRole("link", { name: /^People/ }).textContent).toMatch(/3$/));
    expect(main.getByRole("link", { name: /^Positions/ }).textContent).toMatch(/2$/);
    expect(main.getByRole("link", { name: /^Sites/ }).textContent).toMatch(/1$/);
    expect(main.queryByRole("link", { name: /^Food costing/ })).toBeNull();
    const nav = within(screen.getByRole("navigation", { name: "Main" }));
    const phone = nav.getAllByRole("link").filter((a) => a.getAttribute("data-desk") !== "only");
    expect(phone.map((a) => a.textContent)).toEqual(["Overview", "Kitchen", "Stock", "Sales", "More"]);
    // On a desk the sidebar holds every menu; the ones a phone keeps behind More are drawn only there.
    expect(nav.getByRole("link", { name: "Management" }).getAttribute("data-desk")).toBe("only");
    expect(main.getByRole("link", { name: /^My shifts/ }).getAttribute("href")).toBe("#my");
    expect(main.getByRole("link", { name: /^Roster/ }).getAttribute("href")).toBe("#roster");
    expect(nav.getByRole("link", { name: "More" }).getAttribute("href")).toBe("/#more");
    // Everyone gets the same sidebar on a monitor (the class the wide layout hangs on).
    expect(document.querySelector(".fc-screen")?.className).toBe("fc-screen fc-screen--desk");
  });

  it("remembers the business's staff template from /me and applies its sidebar fold to the page", async () => {
    fakeServer({
      "GET /me": {
        body: {
          ...me("owner"),
          activeCompany: { ...me("owner").activeCompany, templates: { staff: { ...standardTemplate("staff"), sidebar: "folded" } } },
        },
      },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: true, tasks: true } },
      ...lists,
    });
    try {
      render(<App />);
      expect(await screen.findByRole("heading", { name: "Overview" })).toBeTruthy();
      expect(liveTemplate("staff")?.sidebar).toBe("folded");
      expect(document.documentElement.getAttribute(SIDEBAR_FOLD)).toBe("folded");
    } finally {
      rememberTemplates({}, "staff");
    }
  });

  it("carries the install's own name where only shifts are planned, and offers no food costing", async () => {
    setInstall({ productName: "Shifty", startApp: "shifts" });
    fakeServer({
      "GET /me": { body: me("admin") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      ...lists,
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Shifty" })).toBeTruthy();
    await waitFor(() => expect(within(screen.getByRole("main")).getByRole("link", { name: /^People/ }).textContent).toMatch(/3$/));
    expect(screen.queryByRole("link", { name: /^Food costing/ })).toBeNull();
    // The block "Other apps" holds only what this install has: the back office, never food costing.
    const apps = within(screen.getByRole("navigation", { name: "Main" }))
      .getAllByRole("link")
      .filter((a) => a.getAttribute("data-group") === "apps");
    expect(apps.map((a) => `${a.textContent}:${a.getAttribute("href")}`)).toEqual(["Back office:/admin/#home"]);
  });

  it("shows the screens of the Staff menu as a row under the header, and the bar leads to the other menus", async () => {
    setInstall({ productName: "Shifty", startApp: "shifts" });
    window.location.hash = "#people";
    fakeServer({
      "GET /me": { body: me("admin") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true, tasks: true, loyalty: false } },
      ...lists,
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann", positionIds: [] }] } },
    });
    render(<App />);
    const row = await screen.findByRole("navigation", { name: "Screens of this menu" });
    const links = within(row).getAllByRole("link");
    expect(links.map((a) => `${a.textContent}:${a.getAttribute("href")}`)).toEqual([
      "My shifts:#my",
      "Roster:#roster",
      "Tasks:#tasks",
      "People:#people",
      "Requests:#roster/asks",
      "Clock:#clock",
      "Dimona:#dimona",
      "Settings:/#settings/staff",
    ]);
    expect(within(row).getByRole("link", { name: "People" }).getAttribute("aria-current")).toBe("page");
    const bar = within(screen.getByRole("navigation", { name: "Main" }));
    await waitFor(() =>
      expect(bar.getAllByRole("link").map((a) => a.textContent)).toEqual([
        "Shifty",
        "Staff",
        "Floor and screens",
        "Management",
        "More",
        "Admin",
        "Back office",
      ]),
    );
    expect(bar.getByRole("link", { name: "Management" }).getAttribute("href")).toBe("/admin/#team");
  });

  it("gives ordinary staff their own shifts and reads no list of people for them, whatever the address", async () => {
    for (const hash of ["#people", "#roster", "#roster/asks", "#roster/times/p1", "#sites"]) {
      window.location.hash = hash;
      const server = fakeServer({
        "GET /me": { body: me("cook") },
        "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      });
      render(<App />);
      expect((await screen.findByRole("link", { name: /^My shifts.*Your shifts, open shifts/ })).getAttribute("href")).toBe("#my");
      expect(
        within(screen.getByRole("navigation"))
          .getAllByRole("link")
          .map((a) => a.textContent),
      ).toEqual(["Overview", "Staff", "You"]);
      expect(document.querySelector(".fc-screen")?.className, hash).toBe("fc-screen fc-screen--desk");
      expect(
        server.calls.map((c) => c.path),
        hash,
      ).toEqual([
        "/me",
        "/kitchen/apps",
        `/kitchen/my/home?today=${today()}`,
        "/kitchen/home-layout",
        `/kitchen/my/home/planner?today=${today()}`,
      ]);
      cleanup();
      sessionStorage.clear(); // each address is a new tab: the app's last start is not kept between them
    }
  });

  it("greets a person on Home and shows their own hours, from what the server worked out", async () => {
    fakeServer({
      "GET /me": { body: me("cook") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      "GET /kitchen/my/home": {
        body: {
          me: { id: "p1", name: "Ana Smet" },
          next: null,
          clock: { status: "in", since: Date.UTC(2026, 11, 13, 9, 0), todayMin: 90 },
          week: { from: "2026-12-07", to: "2026-12-13", workedMin: 600, unapprovedMin: 0, plannedMin: 0 },
          month: { workedMin: 2400, unapprovedMin: 0 },
          year: { year: 2026, workedMin: 60, unapprovedMin: 0 },
          tasks: null,
        },
      },
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: /^Good (morning|afternoon|evening), Ana\.$/ })).toBeTruthy();
    // 600 min = 10 h, 2400 min = 40 h, 60 min = 1 h; 90 minutes worked today = 1 h 30 min.
    expect(await screen.findByText("10 h")).toBeTruthy();
    expect(screen.getByText("40 h")).toBeTruthy();
    expect(screen.getByText("1 h")).toBeTruthy();
    expect(screen.getByText(/1 h 30 min worked today/)).toBeTruthy();
    expect(screen.getByText(/Nothing planned for you yet/)).toBeTruthy();
  });

  it("opens a person's own shifts and their times for any role", async () => {
    window.location.hash = "#my";
    const server = fakeServer({
      "GET /me": { body: me("cook") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      "GET /kitchen/my/roster": { body: { me: null } },
      "GET /kitchen/my/availability": { body: { me: { id: "p1", name: "Ana" }, availability: [], timeOff: [] } },
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "My shifts" })).toBeTruthy();
    expect(await screen.findByText(/isn't linked to a person/)).toBeTruthy();
    expect(within(screen.getByRole("navigation")).getByRole("link", { name: "Staff" }).getAttribute("aria-current")).toBe("page");
    cleanup();
    window.location.hash = "#my/times";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "When I can work" })).toBeTruthy();
    expect(server.sent("/kitchen/my/availability")).toHaveLength(1);
  });

  it("opens the planners' answers and one person's times for a manager", async () => {
    window.location.hash = "#roster/asks";
    fakeServer({
      "GET /me": { body: me("manager") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      ...lists,
      "GET /kitchen/people": { body: { people: [{ id: "p1", name: "Ann" }] } },
      "GET /kitchen/time-off": { body: { timeOff: [] } },
      "GET /kitchen/shift-requests": { body: { requests: [], shifts: [] } },
      "GET /kitchen/roster/seen": { body: { publishes: [] } },
      "GET /kitchen/availability": { body: { availability: [] } },
    });
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Requests and days off" })).toBeTruthy();
    cleanup();
    window.location.hash = "#roster/times/p1";
    render(<App />);
    expect(await screen.findByRole("heading", { name: "When Ann can work" })).toBeTruthy();
  });

  it("opens the Dimona list as a page of its own for a planner, and the old address too", async () => {
    const routes = {
      "GET /me": { body: me("manager") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
      "GET /kitchen/dimona": { body: { lines: [], missingNumbers: [] } },
    };
    window.location.hash = "#dimona/2027-01-13";
    const server = fakeServer(routes);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Dimona list" })).toBeTruthy();
    expect(server.sent("/kitchen/dimona")[0]!.path).toBe("/kitchen/dimona?from=2027-01-11&to=2027-01-24");
    cleanup();
    window.location.hash = "#roster/dimona/2027-01-13";
    fakeServer(routes);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "Dimona list" })).toBeTruthy();
  });

  it("has no Dimona line and no Dimona page for a planner when the business hides the list", async () => {
    window.location.hash = "#dimona/2027-01-13";
    const server = fakeServer({
      "GET /me": { body: me("manager") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true, tasks: false, dimona: false } },
    });
    render(<App />);
    // The address opens the first screen instead, and that screen offers no way to the list.
    await screen.findByRole("link", { name: /^My shifts.*Your shifts, open shifts/ });
    expect(screen.queryByRole("heading", { name: "Dimona list" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Dimona/ })).toBeNull();
    expect(server.sent("/kitchen/dimona")).toHaveLength(0);
  });

  it("gives ordinary staff no Dimona page", async () => {
    window.location.hash = "#dimona";
    const server = fakeServer({
      "GET /me": { body: me("cook") },
      "GET /kitchen/apps": { body: { kitchen: false, inventory: false, shifts: true } },
    });
    render(<App />);
    await screen.findByRole("link", { name: /^My shifts.*Your shifts, open shifts/ });
    expect(screen.queryByRole("heading", { name: "Dimona list" })).toBeNull();
    expect(server.sent("/kitchen/dimona")).toHaveLength(0);
  });

  it("says who can switch it on where the business doesn't use shift planning", async () => {
    const server = fakeServer({
      "GET /me": { body: me("manager") },
      "GET /kitchen/apps": { body: { kitchen: true, inventory: true, shifts: false, tasks: false } },
    });
    render(<App />);
    expect(await screen.findByText(/Shift planning is switched off for this business/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open You" }).getAttribute("href")).toBe("/#account");
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(server.sent("/kitchen/people")).toEqual([]);
  });

  it("sends someone who isn't signed in to the front door", async () => {
    fakeServer({ "GET /me": { status: 401, body: { error: "Sign in first." } } });
    render(<App />);
    expect(await screen.findByText("Sign in to Foodcost first. Shift planning uses the same account.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/");
  });
});
