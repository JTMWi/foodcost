import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StockView } from "../src/api.ts";
import { Movement } from "../src/screens/Movement.tsx";
import { fakeServer, type Call } from "./server.ts";

/*
 * A stock movement tried again is recorded once. The request can arrive while its answer is lost: the screen
 * can't know, so the second try must carry the same id, and the server then sees a repeat.
 */
const company = { id: "co1", name: "Bistro", role: "cook", currency: "EUR" };
const stock: StockView = {
  site: { id: "s1", name: "Main" },
  locations: [
    { id: "cooler", name: "Cooler" },
    { id: "dry", name: "Dry store" },
  ],
  items: [
    {
      id: "butter",
      ingredientId: "ing-butter",
      name: "Butter",
      unit: "kg",
      minQty: null,
      parQty: null,
      step: 1,
      packName: null,
      packSize: null,
      supply: false,
      levels: { cooler: 10 },
      total: 10,
      low: false,
      countedAt: null,
    },
  ],
};
const ids = (calls: Call[]) => calls.map((c) => (c.body as { eventId: string }).eventId);
const more = () => fireEvent.click(screen.getByRole("button", { name: "More kg" }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a stock movement sent again", () => {
  it("carries the same id after a lost answer, says it is safe to try again, and a new id for the next movement", async () => {
    let signal = false;
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/stock/waste-reasons": { body: ["Spoiled", "Dropped"] },
      "GET /kitchen/barcodes": { body: [] },
      "POST /kitchen/stock/used": () => (signal ? { body: { moves: [], short: [] } } : "no signal"),
    });
    render(<Movement kind="wasted" itemId="butter" company={company} go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Spoiled" }));
    for (let i = 0; i < 3; i++) more();

    // The first try: no answer comes back.
    fireEvent.click(screen.getByRole("button", { name: "Throw it away" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "We could not tell whether this was saved. Try again: it will not be counted twice.",
    );

    // The second try gets through.
    signal = true;
    fireEvent.click(screen.getByRole("button", { name: "Throw it away" }));
    expect(await screen.findByText("3 kg Butter thrown away (spoiled).")).toBeTruthy();
    const sent = server.sent("/kitchen/stock/used");
    expect(sent).toHaveLength(2);
    expect(sent[0]!.body).toEqual(sent[1]!.body);
    expect(sent[0]!.body).toMatchObject({
      kind: "wasted",
      ingredientId: "ing-butter",
      qty: 3,
      unit: "kg",
      locationId: "cooler",
      reason: "Spoiled",
    });
    const [first, second] = ids(sent);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);

    // The next movement, the very same amount again, is a new one.
    for (let i = 0; i < 3; i++) more();
    fireEvent.click(screen.getByRole("button", { name: "Throw it away" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/used")).toHaveLength(3));
    expect(ids(server.sent("/kitchen/stock/used"))[2]).not.toBe(first);
  });

  it("is another movement, with another id, when the amount is changed after a failed try", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": { body: [] },
      "POST /kitchen/stock/moved": "no signal",
    });
    render(<Movement kind="moved" itemId="butter" company={company} go={vi.fn()} />);
    await screen.findByRole("button", { name: "Move it" });
    more();
    fireEvent.click(screen.getByRole("button", { name: "Move it" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/moved")).toHaveLength(2));
    more();
    fireEvent.click(screen.getByRole("button", { name: "Move it" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/moved")).toHaveLength(3));
    const sent = server.sent("/kitchen/stock/moved");
    expect(sent.map((c) => (c.body as { qty: number }).qty)).toEqual([1, 1, 2]);
    const [a, b, c] = ids(sent);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});
