import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Movement } from "../src/screens/Movement.tsx";
import type { StockView } from "../src/api.ts";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

/* A delivery tried again after no answer is counted once: the same movement is sent with the same id. */
const company = { id: "co9", name: "Bistro", role: "cook", currency: "EUR" };
const stock: StockView = {
  site: { id: "s1", name: "Main" },
  locations: [{ id: "dry", name: "Dry store" }],
  items: [
    {
      id: "flour",
      ingredientId: "ing-flour",
      name: "Flour",
      unit: "kg",
      minQty: null,
      parQty: null,
      step: 1,
      packName: null,
      packSize: null,
      supply: false,
      levels: { dry: 10 },
      total: 10,
      low: false,
      countedAt: null,
    },
  ],
};
const eventIds = (server: ReturnType<typeof fakeServer>) =>
  server.sent("/kitchen/stock/used").map((c) => (c.body as { eventId: string }).eventId);

describe("a delivery tried again", () => {
  it("keeps its id after no answer, says it will not be counted twice, and renews it for the next delivery", async () => {
    let tries = 0;
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": { body: [] },
      "GET /kitchen/stock/waste-reasons": { body: [] },
      "POST /kitchen/stock/used": () => (tries++ === 0 ? "no signal" : { body: { moves: [], short: [] } }),
    });
    render(<Movement kind="received" itemId="flour" company={company as never} go={() => {}} />);
    await screen.findByRole("button", { name: "More kg" });
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "We could not tell whether this was saved. Try again: it will not be counted twice.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    await waitFor(() => expect(eventIds(server)).toHaveLength(2));
    const [first, second] = eventIds(server);
    expect(second).toBe(first);

    // The next delivery is a new movement.
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    await waitFor(() => expect(eventIds(server)).toHaveLength(3));
    expect(eventIds(server)[2]).not.toBe(first);
  });

  it("sends a new id when the amount was changed between tries", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": { body: [] },
      "GET /kitchen/stock/waste-reasons": { body: [] },
      "POST /kitchen/stock/used": "no signal",
    });
    render(<Movement kind="received" itemId="flour" company={company as never} go={() => {}} />);
    await screen.findByRole("button", { name: "More kg" });
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    await waitFor(() => expect(eventIds(server)).toHaveLength(2));
    expect(eventIds(server)[1]).not.toBe(eventIds(server)[0]);
  });
});
