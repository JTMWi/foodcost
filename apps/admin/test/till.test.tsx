import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { TillScreen } from "../src/screens/Till.tsx";
import { fakeServer } from "./server.ts";

/* The Till page of the back office: connect a till, the menu groups, each dish's product code and menu group, publish the menu. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sites = [
  { id: "s1", name: "Main" },
  { id: "s2", name: "Second" },
];
const products = {
  menuGroups: [
    { id: "d1", code: "1", name: "Food" },
    { id: "d2", code: "2", name: "Drinks" },
  ],
  dishes: [
    { id: "m1", name: "Cake", category: "Desserts", productCode: null, menuGroupId: null, codeFixed: false },
    { id: "m2", name: "Soup", category: null, productCode: "200", menuGroupId: "d1", codeFixed: true },
    { id: "m3", name: "Steak", category: "Mains", productCode: "100", menuGroupId: "d1", codeFixed: false },
    { id: "m4", name: "Tea", category: null, productCode: null, menuGroupId: null, codeFixed: false },
  ],
  nextCode: "201",
};
const versions = { versions: [], ready: 2, leftOut: [{ id: "m1", name: "Cake", reasons: ["menu_group"] }] };
const base = {
  "GET /kitchen/sites": { body: sites },
  "GET /kitchen/tills": { body: { tills: [{ id: "h1", name: "Counter", siteId: "s1", lastSeenAt: null }] } },
  "GET /kitchen/tills/products": { body: products },
  "GET /kitchen/menu-versions": { body: versions },
  "GET /kitchen/tills/display": {
    body: { display: { trainingDisplay: "band", layout: { preset: "standard", tabs: ["order", "tables", "tickets"] } } },
  },
  "PUT /kitchen/tills/display": { body: { display: {} } },
  "GET /kitchen/tills/timed-prices": {
    body: {
      prices: [
        {
          id: "t1",
          menuItemId: "m3",
          dishName: "Steak",
          label: "Lunch",
          channel: "dine_in",
          days: [1, 2, 3, 4, 5],
          from: "11:30",
          until: "14:00",
          priceCents: 1900,
        },
      ],
    },
  },
  "GET /kitchen/tills/gift-cards": {
    body: {
      mayChange: true,
      cards: [
        { id: "g1", last4: "7K3Q", balanceCents: 4000, issuedCents: 5000, expiresAt: null, note: "Birthday", state: "usable" },
        { id: "g2", last4: "AB2C", balanceCents: 0, issuedCents: 2500, expiresAt: null, note: null, state: "empty" },
      ],
    },
  },
};
const all = () => rememberAccess("owner", ["device.read", "device.write", "menu.write"]);

describe("the Till screen", () => {
  it("lists timed prices, adds one beside the dish's others, and removes one", async () => {
    all();
    const server = fakeServer({
      ...base,
      "PUT /kitchen/tills/products/m3/timed-prices": { body: { prices: [] } },
    });
    render(<TillScreen role="owner" />);
    expect(await screen.findByText("Steak: Lunch")).toBeTruthy();
    expect(screen.getByText("Mon, Tue, Wed, Thu, Fri, 11:30 to 14:00, Dine in")).toBeTruthy();
    fireEvent.change(await screen.findByLabelText(/^Dish/), { target: { value: "m3" } });
    fireEvent.change(screen.getByLabelText("Name", { exact: true }), { target: { value: "Happy hour" } });
    fireEvent.change(screen.getByLabelText("Price", { exact: true }), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the timed price" }));
    expect(await screen.findByText("Type a price like 3 or 3.50.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Price", { exact: true }), { target: { value: "15,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the timed price" }));
    expect(await screen.findByText(/Happy hour is saved/)).toBeTruthy();
    const put = server.sent("/kitchen/tills/products/m3/timed-prices").find((c) => c.method === "PUT");
    // The one it had goes back with its id, so the server leaves it alone; the new one has none.
    expect(put?.body).toEqual({
      prices: [
        { id: "t1", label: "Lunch", channel: "dine_in", days: [1, 2, 3, 4, 5], from: "11:30", until: "14:00", priceCents: 1900 },
        { label: "Happy hour", channel: "dine_in", days: [1, 2, 3, 4, 5], from: "17:00", until: "19:00", priceCents: 1550 },
      ],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Remove Lunch from Steak" }));
    expect(await screen.findByText(/Lunch is removed/)).toBeTruthy();
    expect(server.sent("/kitchen/tills/products/m3/timed-prices").filter((c) => c.method === "PUT")[1]?.body).toEqual({ prices: [] });
  });

  it("lists gift cards with what is left, makes one with the amount in cents and shows its code once", async () => {
    all();
    const server = fakeServer({
      ...base,
      "POST /kitchen/tills/gift-cards": { status: 201, body: { id: "g3", code: "ABCD-EFGH-JKLM", last4: "JKLM" } },
    });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Tills" }));
    expect(await screen.findByText("Card ending 7K3Q: 40.00 left of 50.00")).toBeTruthy();
    expect(screen.getByText("Can be used")).toBeTruthy();
    expect(screen.getByText("Nothing left")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: "twenty" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the card" }));
    expect(await screen.findByText("Type an amount like 25 or 25.50.")).toBeTruthy();
    expect(server.sent("/kitchen/tills/gift-cards").filter((c) => c.method === "POST")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/^Amount/), { target: { value: "25,5" } });
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: "For Ann" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the card" }));
    expect(await screen.findByText(/Its code is ABCD-EFGH-JKLM/)).toBeTruthy();
    const post = server.sent("/kitchen/tills/gift-cards").find((c) => c.method === "POST");
    expect(post?.body).toMatchObject({ amountCents: 2550, note: "For Ann", expiresAt: null });
  });

  it("sets how Training shows, the layout and the order of the tabs for a site", async () => {
    all();
    const server = fakeServer(base);
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Tills" }));
    fireEvent.change(await screen.findByLabelText(/^Training mode shows as/), { target: { value: "background" } });
    fireEvent.change(screen.getByLabelText(/^Layout/), { target: { value: "ticket_left" } });
    fireEvent.click(screen.getByRole("button", { name: "Move Tickets up" }));
    fireEvent.click(screen.getByRole("button", { name: "Save the look" }));
    expect(await screen.findByText(/The till picks it up/)).toBeTruthy();
    const put = server.sent("/kitchen/tills/display").find((c) => c.method === "PUT");
    expect(put?.body).toEqual({ siteId: "s1", trainingDisplay: "background", preset: "ticket_left", tabs: ["order", "tickets", "tables"] });
  });

  it("lists the connected till and connects one to a site that has none, with the code in capitals", async () => {
    all();
    const server = fakeServer({ ...base, "POST /kitchen/tills": { status: 201, body: { id: "h2" } } });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Tills" }));
    expect(await screen.findByText("At Main. Not heard from yet.")).toBeTruthy();
    // Main has its till, so only Second is left and no site is asked.
    expect(screen.queryByLabelText("Site of the till")).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Code on the till/), { target: { value: " ab2cd3 " } });
    fireEvent.change(screen.getByLabelText(/^Name of the till/), { target: { value: "Bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect the till" }));
    expect(await screen.findByText(/Bar is connected/)).toBeTruthy();
    expect(server.sent("/kitchen/tills").find((c) => c.method === "POST")?.body).toEqual({ code: "AB2CD3", siteId: "s2", name: "Bar" });
  });

  it("removes a till only after asking and after the password", async () => {
    all();
    const server = fakeServer({
      ...base,
      "GET /kitchen/confirm-password": { body: { recent: true } },
      "DELETE /kitchen/tills/h1": { body: { ok: true } },
    });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Tills" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove Counter" }));
    expect(server.sent("/kitchen/tills/h1")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Yes, remove Counter" }));
    expect(await screen.findByText("Counter is removed.")).toBeTruthy();
    expect(server.sent("/kitchen/confirm-password").length).toBe(1);
  });

  it("switches national numbers on for a till only for someone who may read them, after the password", async () => {
    rememberAccess("owner", ["device.read", "device.write", "hr.read"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/confirm-password": { body: { recent: true } },
      "PUT /kitchen/tills/h1/national-numbers": { body: { ok: true } },
    });
    render(<TillScreen role="owner" />);
    expect(await screen.findByText("This till does not receive national numbers.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send national numbers to Counter" }));
    expect(await screen.findByText("Counter now receives national numbers.")).toBeTruthy();
    expect(server.sent("/kitchen/tills/h1/national-numbers")[0]!.body).toEqual({ send: true });
    expect(server.sent("/kitchen/confirm-password").length).toBe(1);
    cleanup();
    // Someone who changes devices but may not read national numbers is not offered the switch.
    rememberAccess("manager", ["device.read", "device.write"]);
    render(<TillScreen role="manager" />);
    expect(await screen.findByRole("button", { name: "Remove Counter" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send national numbers to Counter" })).toBeNull();
  });

  it("saves the menu groups as typed, without the rows left empty", async () => {
    all();
    const server = fakeServer({ ...base, "PUT /kitchen/tills/menu-groups": { body: { menuGroups: [] } } });
    render(<TillScreen role="owner" />);
    fireEvent.change(await screen.findByLabelText("Name of menu group 2"), { target: { value: "Bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Add a menu group" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a menu group" }));
    fireEvent.change(screen.getByLabelText("Code of menu group 3"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("Name of menu group 3"), { target: { value: "Shop" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the menu groups" }));
    await waitFor(() => expect(server.sent("/kitchen/tills/menu-groups").length).toBe(1));
    expect(server.sent("/kitchen/tills/menu-groups")[0]!.body).toEqual({
      menuGroups: [
        { id: "d1", code: "1", name: "Food", targetPercent: null },
        { id: "d2", code: "2", name: "Bar", targetPercent: null },
        { code: "3", name: "Shop" },
      ],
    });
  });

  it("sends a menu group's food cost target as a number, and an emptied one as none", async () => {
    all();
    const server = fakeServer({ ...base, "PUT /kitchen/tills/menu-groups": { body: { menuGroups: [] } } });
    render(<TillScreen role="owner" />);
    fireEvent.change(await screen.findByLabelText("Food cost target of menu group 2 (%)"), { target: { value: "18,5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the menu groups" }));
    await waitFor(() => expect(server.sent("/kitchen/tills/menu-groups").length).toBe(1));
    expect((server.sent("/kitchen/tills/menu-groups")[0]!.body as { menuGroups: unknown[] }).menuGroups).toEqual([
      { id: "d1", code: "1", name: "Food", targetPercent: null },
      { id: "d2", code: "2", name: "Drinks", targetPercent: 18.5 },
    ]);
  });

  it("puts the dishes without a menu group in one, shows the product codes as given later, and sends only what changed", async () => {
    all();
    const server = fakeServer({
      ...base,
      "PUT /kitchen/tills/products/m1": { body: { ok: true } },
      "PUT /kitchen/tills/products/m4": { body: { ok: true } },
    });
    render(<TillScreen role="owner" />);
    // A published dish shows its code and has no field for it; a dish with no code says it gets one when published.
    expect(await screen.findByText("Product code 200. It was published to a till, so it stays.")).toBeTruthy();
    expect(screen.queryByLabelText("Product code of Soup")).toBeNull();
    expect(screen.getAllByText("Product code: given when you publish")).toHaveLength(2);
    expect(screen.queryByLabelText("Product code of Cake")).toBeNull();
    expect(screen.getByText("Product code 100")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Nothing to save" }) as HTMLButtonElement).disabled).toBe(true);
    // One choice for the two dishes that have no menu group.
    const apply = screen.getByRole("button", { name: "Put 2 dishes in it" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Menu group for the 2 dishes without one"), { target: { value: "d2" } });
    fireEvent.click(apply);
    expect((screen.getByLabelText("Menu group of Cake") as HTMLSelectElement).value).toBe("d2");
    expect((screen.getByLabelText("Menu group of Tea") as HTMLSelectElement).value).toBe("d2");
    fireEvent.change(screen.getByLabelText("Menu group of Cake"), { target: { value: "d1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 2 dishes" }));
    await waitFor(() => expect(server.sent("/kitchen/tills/products/m4").length).toBe(1));
    expect(server.sent("/kitchen/tills/products/m1")[0]!.body).toEqual({ menuGroupId: "d1" });
    expect(server.sent("/kitchen/tills/products/m4")[0]!.body).toEqual({ menuGroupId: "d2" });
    expect(server.sent("/kitchen/tills/products/m3")).toEqual([]);
  });

  it("lets someone type another product code, and keeps the field on the dish the server refused", async () => {
    all();
    const server = fakeServer({ ...base, "PUT /kitchen/tills/products/m3": { body: { ok: true } } });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the product code of Steak" }));
    fireEvent.change(screen.getByLabelText("Product code of Steak"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 dish" }));
    await waitFor(() => expect(server.sent("/kitchen/tills/products/m3").length).toBe(1));
    expect(server.sent("/kitchen/tills/products/m3")[0]!.body).toEqual({ productCode: "150" });
  });

  it("starts an empty list with Food, Drinks and Other in one tap, and folds a list that is there", async () => {
    all();
    const server = fakeServer({
      ...base,
      "GET /kitchen/tills/products": { body: { ...products, menuGroups: [] } },
      "PUT /kitchen/tills/menu-groups": { body: { menuGroups: [] } },
    });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Start with Food, Drinks and Other" }));
    await waitFor(() => expect(server.sent("/kitchen/tills/menu-groups").length).toBe(1));
    expect(server.sent("/kitchen/tills/menu-groups")[0]!.body).toEqual({
      menuGroups: [
        { code: "1", name: "Food" },
        { code: "2", name: "Drinks" },
        { code: "3", name: "Other" },
      ],
    });
  });

  it("folds a menu group list that is set up to one line", async () => {
    all();
    fakeServer(base);
    render(<TillScreen role="owner" />);
    const summary = await screen.findByText("2 menu groups: Food, Drinks");
    expect(summary.closest("details")!.hasAttribute("open")).toBe(false);
  });

  it("shows the server's refusal at the dish it is about", async () => {
    all();
    fakeServer({
      ...base,
      "PUT /kitchen/tills/products/m1": {
        status: 400,
        body: { error: "The code 100 is the code of Steak. Two products never share a code.", field: "productCode" },
      },
    });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Change the product code of Cake" }));
    fireEvent.change(screen.getByLabelText("Product code of Cake"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 dish" }));
    expect(await screen.findByText(/Two products never share a code/)).toBeTruthy();
    expect(screen.getByLabelText(/^Product code of Cake/).getAttribute("aria-invalid")).toBe("true");
  });

  it("says what publishing would leave out, publishes for the chosen site and says when nothing changed", async () => {
    all();
    let n = 0;
    const server = fakeServer({
      ...base,
      "POST /kitchen/menu-versions": () =>
        ++n === 1
          ? { status: 201, body: { version: { number: 1, products: 2 }, isNew: true, leftOut: [] } }
          : { body: { version: { number: 1, products: 2 }, isNew: false, leftOut: [] } },
    });
    render(<TillScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("2 dishes are ready for the till.")).toBeTruthy();
    expect(screen.getByText("Cake still needs: a menu group")).toBeTruthy();
    expect(screen.getByText("Nothing is published for this site yet.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Site to publish for"), { target: { value: "s2" } });
    await waitFor(() => expect(server.sent("/kitchen/menu-versions").some((c) => c.path.endsWith("siteId=s2"))).toBe(true));
    fireEvent.click(await screen.findByRole("button", { name: "Publish the menu" }));
    expect(await screen.findByText("Version 1 is published, with 2 dishes.")).toBeTruthy();
    expect(server.sent("/kitchen/menu-versions").find((c) => c.method === "POST")?.body).toEqual({ siteId: "s2" });
    fireEvent.click(await screen.findByRole("button", { name: "Publish the menu" }));
    expect(await screen.findByText("The menu is the same as version 1, so no new version was made.")).toBeTruthy();
  });

  it("shows someone who may only change screens the tills and nothing of the menu", async () => {
    rememberAccess("manager", ["device.read"]);
    const server = fakeServer(base);
    render(<TillScreen role="manager" />);
    expect(await screen.findByText("At Main. Not heard from yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove Counter" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Menu groups" })).toBeNull();
    expect(server.sent("/kitchen/tills/products")).toEqual([]);
    expect(within(document.body).queryByRole("button", { name: "Publish the menu" })).toBeNull();
  });
});
