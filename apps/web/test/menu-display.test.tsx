import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { MenuDetail, MenuEditor } from "../src/screens/Menu.tsx";
import { fakeServer } from "./server.ts";

/* A manager marks a dish sold out in one tap and writes what guests read on a menu screen. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const labels = { allergens: { contains: [], mayContain: [], notChecked: [], diet: {} }, incomplete: [], nutrition: null };
const dish = (extra: object = {}) => ({
  id: "m1",
  name: "Bread basket",
  category: "Starters",
  stationId: null,
  customerDescription: "Warm, with butter",
  hidden: false,
  soldOut: false,
  ownTargetPercent: null,
  targetPercent: 30,
  components: [],
  labels,
  ...extra,
});

describe("sold out and the menu screens", () => {
  it("sends one tap to sold out, says so, and offers to put it back", async () => {
    rememberAccess("manager", ["menu.read", "menu.write"]);
    const server = fakeServer({
      "GET /kitchen/menu/m1": { body: dish() },
      "PUT /kitchen/menu/m1/sold-out": { body: { batchId: "b1" } },
    });
    render(<MenuDetail id="m1" currency="EUR" role="manager" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as sold out" }));
    await waitFor(() => expect(server.sent("/kitchen/menu/m1/sold-out")).toHaveLength(1));
    expect(server.sent("/kitchen/menu/m1/sold-out")[0]!.body).toEqual({ soldOut: true });
    expect(await screen.findByText(/Sold out: menu screens show this dish as sold out/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back on the menu" })).toBeTruthy();
  });

  it("gives a cook no button for it", async () => {
    rememberAccess("cook", ["menu.read"]);
    fakeServer({ "GET /kitchen/menu/m1": { body: dish({ soldOut: true }) } });
    render(<MenuDetail id="m1" currency="EUR" role="cook" go={() => {}} />);
    expect(await screen.findByText(/menu screens show this dish as sold out/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sold out|Back on the menu/ })).toBeNull();
  });

  it("saves the description for guests and whether the dish shows on menu screens", async () => {
    rememberAccess("manager", ["menu.read", "menu.write"]);
    const server = fakeServer({
      "GET /kitchen/menu-settings": { body: { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 }, pricesIncludeTax: true } },
      "GET /kitchen/menu/m1": { body: dish({ prices: [{ channel: "dine_in", priceCents: 1450, vatPercent: 12 }] }) },
      "GET /kitchen/ingredients": { body: [] },
      "GET /kitchen/recipes": { body: [] },
      "PUT /kitchen/menu/m1": { body: { batchId: "b2" } },
    });
    render(<MenuEditor id="m1" go={() => {}} />);
    const box = await screen.findByLabelText(/Description for guests/);
    expect((box as HTMLInputElement).value).toBe("Warm, with butter");
    fireEvent.change(box, { target: { value: "Sourdough, warm" } });
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    fireEvent.click(screen.getByRole("button", { name: "Save dish" }));
    await waitFor(() => expect(server.sent("/kitchen/menu/m1").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/menu/m1").find((c) => c.method === "PUT")!.body).toMatchObject({
      customerDescription: "Sourdough, warm",
      hidden: true,
    });
  });
});
