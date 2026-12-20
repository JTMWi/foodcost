import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { ScreensScreen } from "../src/screens/Screens.tsx";
import { fakeServer } from "./server.ts";

/* An owner pairs a screen with the code it shows and says what it shows; a manager only sees the list. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const site = { id: "s1", name: "Main" };
const pass = { id: "d1", name: "Kitchen pass", siteId: "s1", mode: "kitchen", config: {}, lastSeenAt: Date.now() - 5 * 60_000 };

describe("the Screens screen", () => {
  it("lists the screens with what they show and when they were last seen", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    fakeServer({ "GET /kitchen/screens": { body: { screens: [pass] } }, "GET /kitchen/sites": { body: [site] } });
    render(<ScreensScreen role="owner" go={() => {}} />);
    expect(await screen.findByText("Kitchen pass")).toBeTruthy();
    expect(screen.getByText("Kitchen display")).toBeTruthy();
    expect(screen.getByText(/Seen 5 minutes ago/)).toBeTruthy();
  });

  it("shows a screen that came back with a backup as not paired, and pairs it with a code", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [{ ...pass, lastSeenAt: null, paired: false }] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens/d1/pair": { body: { ok: true } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    expect(await screen.findByText(/Main · Not paired/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Pair this screen" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Code on the screen for Kitchen pass/), { target: { value: "ABC234" } });
    fireEvent.click(button);
    await waitFor(() => expect(server.sent("/kitchen/screens/d1/pair").length).toBe(1));
    expect(server.sent("/kitchen/screens/d1/pair")[0]!.body).toEqual({ code: "ABC234" });
    expect(await screen.findByText(/Kitchen pass is paired/)).toBeTruthy();
  });

  it("sends the code, name, site and options when a screen is paired", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens": { status: 201, body: { id: "d2" } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a screen" }));
    fireEvent.change(screen.getByLabelText(/Code on the screen/), { target: { value: "ABC234" } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Front window" } });
    fireEvent.change(screen.getByLabelText(/^Notice/), { target: { value: "Closed on Monday" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair the screen" }));
    await waitFor(() => expect(server.sent("/kitchen/screens").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/screens").find((c) => c.method === "POST")!.body).toEqual({
      code: "ABC234",
      siteId: "s1",
      name: "Front window",
      mode: "display",
      config: { notice: "Closed on Monday", special: "", showHours: true, showAllergenReminder: false, language: null },
    });
    expect(await screen.findByText(/Front window is paired/)).toBeTruthy();
  });

  it("pairs a kitchen display that shows both, with the flash off and a loud alarm", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens": { status: 201, body: { id: "d9" } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a screen" }));
    fireEvent.change(screen.getByLabelText(/Code on the screen/), { target: { value: "KDS234" } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Pass" } });
    fireEvent.click(within(screen.getByRole("group", { name: "What it shows" })).getByRole("button", { name: "Kitchen display" }));
    // Tasks only: nothing to say about orders coming in.
    fireEvent.click(within(screen.getByRole("group", { name: "Orders or tasks" })).getByRole("button", { name: "Tasks" }));
    expect(screen.queryByRole("group", { name: "Flash when an order comes in" })).toBeNull();
    fireEvent.click(within(screen.getByRole("group", { name: "Orders or tasks" })).getByRole("button", { name: "Both" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Flash when an order comes in" })).getByRole("button", { name: "Off" }));
    fireEvent.click(within(screen.getByRole("group", { name: "How loud" })).getByRole("button", { name: "Loud" }));
    fireEvent.click(screen.getByRole("button", { name: "Pair the screen" }));
    await waitFor(() => expect(server.sent("/kitchen/screens").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/screens").find((c) => c.method === "POST")!.body).toEqual({
      code: "KDS234",
      siteId: "s1",
      name: "Pass",
      mode: "kitchen",
      config: {
        shows: "both",
        flash: false,
        sound: true,
        volume: 100,
        stations: [],
        othersLine: true,
        timerNumbers: true,
        taskLevel: "cook",
        language: null,
      },
    });
  });

  it("gives a kitchen display the stations of its site to show, and asks a prep display which station it helps", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const prep = { ...pass, id: "d7", name: "Prep corner", mode: "prep", config: { ordersUntil: null, ordersStation: null } };
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [pass, prep] } },
      "GET /kitchen/sites": { body: [site, { id: "s2", name: "Second" }] },
      "GET /kitchen/stations": {
        body: {
          stations: [
            { id: "st1", siteId: "s1", name: "Pasta", dishes: 2 },
            { id: "st2", siteId: "s1", name: "Desserts", dishes: 1 },
            { id: "st9", siteId: "s2", name: "Grill", dishes: 0 },
          ],
        },
      },
      "PATCH /kitchen/screens/d1": { body: { ok: true } },
      "POST /kitchen/screens/d7/orders": { body: { ordersUntil: 1, ordersStation: "st2" } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    // The prep display: the tap asks which station, and only this site's stations are offered.
    fireEvent.click(await screen.findByRole("button", { name: "Start receiving orders on Prep corner" }));
    expect(screen.getByText("Which station does it help?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "All stations" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Grill" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Desserts" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d7/orders").map((c) => c.body)).toEqual([{ on: true, stationId: "st2" }]));
    // The kitchen display: tick one station.
    fireEvent.click(await screen.findByRole("button", { name: "Change Kitchen pass" }));
    const stations = screen.getByRole("group", { name: "Stations it shows" });
    expect(within(stations).queryByRole("button", { name: "Grill" })).toBeNull();
    fireEvent.click(within(stations).getByRole("button", { name: "Pasta" }));
    // The bar for the other stations stays; the minutes in numbers go.
    fireEvent.click(within(screen.getByRole("group", { name: "Minutes left in numbers" })).getByRole("button", { name: "Off" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d1")).toHaveLength(1));
    expect((server.sent("/kitchen/screens/d1")[0]!.body as { config: object }).config).toEqual({
      shows: "both",
      flash: true,
      sound: true,
      volume: 60,
      stations: ["st1"],
      othersLine: true,
      timerNumbers: false,
      taskLevel: "cook",
      language: null,
    });
  });

  it("pairs a menu display with its channel, categories in order, text size and switches", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens": { status: 201, body: { id: "d3" } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a screen" }));
    fireEvent.change(screen.getByLabelText(/Code on the screen/), { target: { value: "MNU234" } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Menu TV" } });
    fireEvent.click(screen.getByRole("button", { name: "Menu display" }));
    fireEvent.click(screen.getByRole("button", { name: "Takeaway" }));
    fireEvent.change(screen.getByLabelText(/Categories to show/), { target: { value: "Soups, Mains ," } });
    fireEvent.click(screen.getByRole("button", { name: "Large" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Show prices" })).getByRole("button", { name: "Off" }));
    fireEvent.click(screen.getByRole("button", { name: "Pair the screen" }));
    await waitFor(() => expect(server.sent("/kitchen/screens").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/screens").find((c) => c.method === "POST")!.body).toMatchObject({
      mode: "menu",
      config: { channel: "takeaway", categories: ["Soups", "Mains"], textSize: 3, showPrices: false, showAllergens: true },
    });
  });

  it("pairs a clock-in kiosk with offline use on or off, and says how to lock the tablet", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens": { status: 201, body: { id: "d4" } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a screen" }));
    fireEvent.change(screen.getByLabelText(/Code on the screen/), { target: { value: "CLK234" } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Staff door" } });
    fireEvent.click(screen.getByRole("button", { name: "Clock-in kiosk" }));
    expect(screen.getByText(/Android: turn on Screen pinning/)).toBeTruthy();
    expect(screen.getByText(/iPad: turn on Guided Access/)).toBeTruthy();
    // Off unless someone switches it on: it needs https and longer PINs.
    fireEvent.click(within(screen.getByRole("group", { name: "Work without a connection" })).getByRole("button", { name: "On" }));
    fireEvent.click(screen.getByRole("button", { name: "Pair the screen" }));
    await waitFor(() => expect(server.sent("/kitchen/screens").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/screens").find((c) => c.method === "POST")!.body).toMatchObject({
      mode: "clock",
      config: { offline: true },
    });
  });

  it("shows what a clock kiosk holds unsent, and for how long", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const kiosk = {
      ...pass,
      id: "d5",
      name: "Staff door",
      mode: "clock",
      config: { offline: true },
      unsent: { count: 3, oldest: Date.now() - 5 * 3_600_000 },
    };
    fakeServer({
      "GET /kitchen/screens": {
        body: { screens: [kiosk, { ...pass, id: "d6", name: "Quiet", mode: "clock", unsent: { count: 0, oldest: null } }] },
      },
      "GET /kitchen/sites": { body: [site] },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    expect(await screen.findByText(/3 times not sent yet \(oldest about 5 h\)/)).toBeTruthy();
    expect(screen.queryAllByText(/not sent yet/)).toHaveLength(1);
  });

  it("starts and stops orders on a prep display, and says until when it is helping", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const until = new Date();
    until.setHours(23, 30, 0, 0);
    const at = until.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const prep = { ...pass, id: "d7", name: "Prep corner", mode: "prep", config: { ordersUntil: null } };
    const busy = { ...prep, id: "d8", name: "Cold side", config: { ordersUntil: until.getTime() + 24 * 3_600_000 } };
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [prep, busy, pass] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens/d7/orders": { body: { ordersUntil: 1 } },
      "POST /kitchen/screens/d8/orders": { body: { ordersUntil: null } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    expect(await screen.findByText("Prep corner")).toBeTruthy();
    expect(screen.getAllByText("Prep display")).toHaveLength(2);
    expect(screen.getByText(`Helping with orders until ${at}.`)).toBeTruthy();
    // A kitchen display has no such button.
    expect(screen.queryByRole("button", { name: "Start receiving orders on Kitchen pass" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start receiving orders on Prep corner" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d7/orders").map((c) => c.body)).toEqual([{ on: true, stationId: null }]));
    expect(await screen.findByText(/Prep corner now shows orders next to its tasks/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Stop orders on Cold side" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d8/orders").map((c) => c.body)).toEqual([{ on: false, stationId: null }]));
  });

  it("shows the server's message beside the code when it isn't on a screen", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    fakeServer({
      "GET /kitchen/screens": { body: { screens: [] } },
      "GET /kitchen/sites": { body: [site] },
      "POST /kitchen/screens": { status: 400, body: { error: "That code isn't on a screen right now.", field: "code" } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Add a screen" }));
    fireEvent.change(screen.getByLabelText(/Code on the screen/), { target: { value: "NOPE00" } });
    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: "Window" } });
    fireEvent.click(screen.getByRole("button", { name: "Pair the screen" }));
    expect(await screen.findByText("That code isn't on a screen right now.")).toBeTruthy();
  });

  it("asks twice before removing a screen", async () => {
    rememberAccess("owner", ["device.read", "device.write"]);
    const server = fakeServer({
      "GET /kitchen/screens": { body: { screens: [pass] } },
      "GET /kitchen/sites": { body: [site] },
      "DELETE /kitchen/screens/d1": { body: { ok: true } },
    });
    render(<ScreensScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Change Kitchen pass" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove this screen" }));
    expect(server.sent("/kitchen/screens/d1")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(server.sent("/kitchen/screens/d1")).toHaveLength(1));
  });

  it("gives a manager the list without buttons to change it", async () => {
    rememberAccess("manager", ["device.read"]);
    fakeServer({ "GET /kitchen/screens": { body: { screens: [pass] } }, "GET /kitchen/sites": { body: [site] } });
    render(<ScreensScreen role="manager" go={() => {}} />);
    expect(await screen.findByText("Kitchen pass")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a screen" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Change/ })).toBeNull();
  });
});
