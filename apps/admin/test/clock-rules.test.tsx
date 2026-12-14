import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClockRulesScreen } from "../src/screens/ClockRules.tsx";
import { fakeServer } from "./server.ts";

/* A manager says where people may clock in from their own phone, site by site (ADR 0029, phase 4). */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const none = { own: "anywhere", methods: [], outside: "block", ips: [], circle: null };
const sites = (rules: object = none, tagUrl: string | null = null) => ({ body: { sites: [{ id: "s1", name: "Main", rules, tagUrl }] } });
const put = (server: ReturnType<typeof fakeServer>) => server.sent("/kitchen/clock/rules/s1").find((c) => c.method === "PUT")!.body;

describe("the Clock rules screen", () => {
  it("asks for nothing more while own phones may clock in from anywhere, and saves that", async () => {
    const server = fakeServer({
      "GET /kitchen/clock/rules": sites(),
      "PUT /kitchen/clock/rules/s1": { body: { rules: none, tagUrl: null } },
    });
    render(<ClockRulesScreen />);
    expect(await screen.findByRole("heading", { name: "Clock in on phone" })).toBeTruthy();
    expect(screen.queryByText("What shows someone is at the site")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save Main" }));
    await waitFor(() => expect(server.sent("/kitchen/clock/rules/s1")).toHaveLength(1));
    expect(put(server)).toEqual({ own: "anywhere", methods: [], outside: "block", ips: [], circle: null });
    expect(await screen.findByText("Saved the rules for Main.")).toBeTruthy();
  });

  it("sends the chosen ways, the addresses as a list and the circle as numbers", async () => {
    const server = fakeServer({
      "GET /kitchen/clock/rules": sites(),
      "PUT /kitchen/clock/rules/s1": { body: { rules: none, tagUrl: null } },
    });
    render(<ClockRulesScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Only at the site" }));
    fireEvent.click(screen.getByRole("button", { name: "The site's internet address" }));
    fireEvent.click(screen.getByRole("button", { name: "Phone location" }));
    expect(screen.getByText("Allowed to clock in if none of the above condition(s) are met?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clocks staff in, manager is notified" }));
    fireEvent.change(screen.getByLabelText("Internet addresses of the site"), { target: { value: "203.0.113.7, 198.51.100.0/24" } });
    fireEvent.change(screen.getByLabelText("Latitude"), { target: { value: "50.85" } });
    fireEvent.change(screen.getByLabelText("Longitude"), { target: { value: "4.35" } });
    fireEvent.change(screen.getByLabelText("Radius in metres"), { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Main" }));
    await waitFor(() => expect(server.sent("/kitchen/clock/rules/s1")).toHaveLength(1));
    expect(put(server)).toEqual({
      own: "place",
      methods: ["ip", "circle"],
      outside: "flag",
      ips: ["203.0.113.7", "198.51.100.0/24"],
      circle: { lat: 50.85, lng: 4.35, radius: 120 },
    });
  });

  it("adds the address the manager is on now, and says so when the server cannot tell it", async () => {
    let behindProxy = false;
    fakeServer({
      "GET /kitchen/clock/rules": sites({ ...none, own: "place", methods: ["ip"], ips: ["203.0.113.7"] }),
      "GET /kitchen/clock/my-address": () => ({ body: { ip: "198.51.100.9", behindProxy } }),
    });
    render(<ClockRulesScreen />);
    fireEvent.click(await screen.findByRole("button", { name: "Add the address I am on now" }));
    await waitFor(() =>
      expect((screen.getByLabelText("Internet addresses of the site") as HTMLInputElement).value).toBe("203.0.113.7, 198.51.100.9"),
    );
    behindProxy = true;
    fireEvent.click(screen.getByRole("button", { name: "Add the address I am on now" }));
    expect(await screen.findByText(/TRUSTED_PROXIES/)).toBeTruthy();
  });

  it("shows the tag address, makes a new one, and shows the server's words when a rule is refused", async () => {
    fakeServer({
      "GET /kitchen/clock/rules": sites({ ...none, own: "place", methods: ["tag"] }, "https://shop.example/shifts/#tag/s1.OLD"),
      "POST /kitchen/clock/rules/s1/new-tag": { body: { tagUrl: "https://shop.example/shifts/#tag/s1.NEW" } },
      "PUT /kitchen/clock/rules/s1": {
        status: 400,
        body: { error: "Pick at least one way to tell someone is at the site.", field: "methods" },
      },
    });
    render(<ClockRulesScreen />);
    expect(await screen.findByText("https://shop.example/shifts/#tag/s1.OLD")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make a new tag address" }));
    expect(await screen.findByText("https://shop.example/shifts/#tag/s1.NEW")).toBeTruthy();
    expect(screen.getByText(/Tags with the old one stop working/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save Main" }));
    expect(await screen.findByText("Pick at least one way to tell someone is at the site.")).toBeTruthy();
  });

  it("says when there are no sites", async () => {
    fakeServer({ "GET /kitchen/clock/rules": { body: { sites: [] } } });
    render(<ClockRulesScreen />);
    expect(await screen.findByText(/no sites yet/)).toBeTruthy();
  });
});
