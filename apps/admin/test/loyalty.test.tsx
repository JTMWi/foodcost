import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { LoyaltyScreen } from "../src/screens/Loyalty.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const program = {
  earnBasis: "euro",
  pointsPerUnit: 1,
  itemsScope: "all",
  itemIds: [],
  stampsOn: false,
  stampMinCents: 0,
  stampGoal: 10,
  expireMonths: 24,
  firstNameMode: "optional",
  emailMode: "optional",
  birthDateMode: "off",
  shareSites: true,
  birthdayPoints: 0,
  confirmFrom: 0,
};
const base = {
  "GET /kitchen/loyalty/program": {
    body: {
      program,
      rewards: [{ id: "r1", name: "Free coffee", kind: "percent", menuItemId: null, percent: 100, cost: 12, unit: "points", active: true }],
    },
  },
  "GET /kitchen/loyalty/join-link": { body: { url: "https://shop.example/api/guest/join/c1", qr: "/api/guest/join-qr/c1" } },
  "GET /kitchen/menu": { body: [{ id: "d1", name: "Espresso" }] },
};

describe("the guest loyalty screen", () => {
  it("lists odd activity for an owner and says when there is none", async () => {
    rememberAccess("owner", ["loyalty.read", "loyalty.write", "settings.write"]);
    fakeServer({
      ...base,
      "GET /kitchen/loyalty/odd-activity": {
        body: [{ rule: "many_corrections", by: "Sam", card: "abc123", from: Date.UTC(2026, 11, 18), to: Date.UTC(2026, 11, 19), count: 4 }],
      },
    });
    render(<LoyaltyScreen role="owner" go={() => undefined} />);
    expect(await screen.findByText(/Sam/)).toBeTruthy();
    cleanup();
    fakeServer({ ...base, "GET /kitchen/loyalty/odd-activity": { body: [] } });
    render(<LoyaltyScreen role="owner" go={() => undefined} />);
    expect(await screen.findByText("Nothing odd in the last 30 days.")).toBeTruthy();
  });

  it("shows the join link and its QR, the way guests earn, and the rewards", async () => {
    rememberAccess("owner", ["loyalty.read", "loyalty.write"]);
    fakeServer(base);
    render(<LoyaltyScreen role="owner" go={() => undefined} />);
    expect(await screen.findByDisplayValue("https://shop.example/api/guest/join/c1")).toBeTruthy();
    expect(screen.getByAltText("QR code that opens the page where guests get a card")).toBeTruthy();
    expect(screen.getByText("Free coffee")).toBeTruthy();
    expect(screen.getByText("100 % off a line · 12 points")).toBeTruthy();
    expect(screen.getByLabelText("Months without a visit before points expire")).toHaveProperty("value", "24");
  });

  it("sends only what the form says when the program is saved", async () => {
    rememberAccess("owner", ["loyalty.read", "loyalty.write"]);
    const server = fakeServer({ ...base, "PUT /kitchen/loyalty/program": { body: { program, rewards: [] } } });
    render(<LoyaltyScreen role="owner" go={() => undefined} />);
    fireEvent.change(await screen.findByLabelText("Points for each one"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Birth date"), { target: { value: "optional" } });
    fireEvent.click(screen.getByRole("button", { name: "Save how guests earn" }));
    await waitFor(() => expect(server.sent("/kitchen/loyalty/program").some((c) => c.method === "PUT")).toBe(true));
    const put = server.sent("/kitchen/loyalty/program").find((c) => c.method === "PUT")!;
    expect(put.body).toMatchObject({ pointsPerUnit: 2, birthDateMode: "optional", expireMonths: 24, stampsOn: false, shareSites: true });
  });

  it("adds a reward for a free dish and shows it", async () => {
    rememberAccess("owner", ["loyalty.read", "loyalty.write"]);
    const server = fakeServer({
      ...base,
      "POST /kitchen/loyalty/rewards": {
        body: { id: "r2", name: "Free espresso", kind: "item", menuItemId: "d1", percent: null, cost: 8, unit: "points", active: true },
      },
    });
    render(<LoyaltyScreen role="owner" go={() => undefined} />);
    fireEvent.change(await screen.findByLabelText("Name the guest sees"), { target: { value: "Free espresso" } });
    fireEvent.change(screen.getByLabelText("The guest gets"), { target: { value: "item" } });
    fireEvent.change(await screen.findByLabelText("Dish"), { target: { value: "d1" } });
    fireEvent.change(screen.getByLabelText("Costs"), { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the reward" }));
    expect(await screen.findByText("Free Espresso · 8 points")).toBeTruthy();
    expect(server.sent("/kitchen/loyalty/rewards")[0]!.body).toEqual({
      name: "Free espresso",
      kind: "item",
      menuItemId: "d1",
      cost: 8,
      unit: "points",
    });
  });

  it("is read only for someone who may not write", async () => {
    rememberAccess("viewer", ["loyalty.read"]);
    fakeServer(base);
    render(<LoyaltyScreen role="viewer" go={() => undefined} />);
    await screen.findByText("Free coffee");
    expect(screen.queryByRole("button", { name: "Save how guests earn" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add the reward" })).toBeNull();
  });

  it("sends special offers only after a second tap, and says how many guests get them", async () => {
    rememberAccess("owner", ["loyalty.read", "loyalty.write"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/loyalty/mailings": {
        body: {
          mailOn: true,
          audience: 2,
          mailings: [{ id: "m1", subject: "Old news", language: "en", recipients: 3, createdAt: Date.UTC(2026, 11, 1) }],
        },
      },
      "POST /kitchen/loyalty/mailings": { status: 201, body: { id: "m2", sent: 2 } },
    });
    render(<LoyaltyScreen role="owner" go={() => undefined} />);
    expect(await screen.findByText("2 guests can get this mail.")).toBeTruthy();
    expect(screen.getByText("Old news")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Free dessert" } });
    fireEvent.change(screen.getByLabelText("Your message"), { target: { value: "Come by on Friday." } });
    fireEvent.click(screen.getByRole("button", { name: "Send to 2 guests" }));
    expect(server.sent("/kitchen/loyalty/mailings").filter((c) => c.method === "POST")).toHaveLength(0);
    fireEvent.click(await screen.findByRole("button", { name: "Yes, send it" }));
    expect(await screen.findByText("Sent to 2 guests.")).toBeTruthy();
    await waitFor(() => expect(server.sent("/kitchen/loyalty/mailings").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/loyalty/mailings").filter((c) => c.method === "POST")[0]?.body).toMatchObject({
      subject: "Free dessert",
      body: "Come by on Friday.",
      language: "en",
    });
  });
});
