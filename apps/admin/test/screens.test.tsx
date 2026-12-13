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
      config: { notice: "Closed on Monday", special: "", showHours: true, showAllergenReminder: false },
    });
    expect(await screen.findByText(/Front window is paired/)).toBeTruthy();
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
