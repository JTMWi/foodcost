import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToasts, heldBack, Toaster } from "@foodcost/ui";
import { Movement } from "../src/screens/Movement.tsx";
import type { StockView } from "../src/api.ts";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  clearToasts();
});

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

  it("also says it in a pop-up, so it is seen at the bottom of a long form", async () => {
    fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": { body: [] },
      "GET /kitchen/stock/waste-reasons": { body: [] },
      "POST /kitchen/stock/used": "no signal",
    });
    render(
      <>
        <Movement kind="received" itemId="flour" company={company as never} go={() => {}} />
        <Toaster />
      </>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    const words = "We could not tell whether this was saved. Try again: it will not be counted twice.";
    await waitFor(() => expect(screen.getAllByText(words)).toHaveLength(2));
    // Announced once: the notice speaks, the pop-up stays quiet.
    expect(screen.getAllByRole("alert")).toHaveLength(1);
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

describe("a count of pieces", () => {
  const eggs = { ...stock.items[0]!, id: "eggs", ingredientId: "ing-eggs", name: "Eggs", unit: "each", levels: { dry: 0 }, total: 0 };
  const serve = (item: StockView["items"][number]) =>
    fakeServer({
      "GET /kitchen/stock": { body: { ...stock, items: [item] } },
      "GET /kitchen/barcodes": { body: [] },
      "GET /kitchen/stock/waste-reasons": { body: [] },
    });

  it("says pieces, not each, when the item has no pack", async () => {
    serve(eggs);
    render(<Movement kind="received" itemId="eggs" company={company as never} go={() => {}} />);
    await screen.findByRole("button", { name: "More pieces" });
    expect(screen.queryByText("pc.")).toBeNull();
  });

  it("asks for cases and extra single pieces when the item has a pack", async () => {
    serve({ ...eggs, packName: "case", packSize: 12 });
    render(<Movement kind="received" itemId="eggs" company={company as never} go={() => {}} />);
    await screen.findByRole("button", { name: /^More extra single pieces$/i });
    expect(screen.getByText("of 12 pieces")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "More cases" }));
    fireEvent.click(screen.getByRole("button", { name: /^More extra single pieces$/i }));
    expect(screen.getByText("13 pieces in all")).toBeTruthy();
  });
});

/* A delivery that is typed in and not saved: leaving the form asks first, and nothing is lost by staying. */
describe("leaving the delivery form", () => {
  const answers = {
    "GET /kitchen/stock": { body: stock },
    "GET /kitchen/barcodes": { body: [] },
    "GET /kitchen/stock/waste-reasons": { body: [] },
    "POST /kitchen/stock/used": { body: { moves: [], short: [] } },
  };
  /** What the app's router does: it asks the screen on show before it goes anywhere. */
  const router = () => {
    const went = vi.fn();
    return { went, go: (to: string) => void (heldBack(to) || went(to)) };
  };

  it("goes straight back while nothing is filled in", async () => {
    fakeServer(answers);
    const { went, go } = router();
    render(<Movement kind="received" itemId="flour" company={company as never} go={go} />);
    await screen.findByRole("button", { name: "More kg" });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(went).toHaveBeenCalledWith("home");
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("asks with an amount filled in, keeps the entry on Stay and leaves on Leave without saving", async () => {
    const server = fakeServer(answers);
    const { went, go } = router();
    render(<Movement kind="received" itemId="flour" company={company as never} go={go} />);
    await screen.findByRole("button", { name: "More kg" });
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(went).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog").textContent).toContain(
      "This delivery is not in stock yet. If you leave now, what you filled in is lost.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Stay and finish" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    // The 2 kg are still there: saving sends them.
    fireEvent.click(screen.getByRole("button", { name: "Put it in stock" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/used")).toHaveLength(1));
    expect(server.sent("/kitchen/stock/used")[0]!.body).toMatchObject({ kind: "received", qty: 2, unit: "kg" });
    // Saved: nothing is held back any more.
    await screen.findByRole("status");
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(went).toHaveBeenLastCalledWith("home");

    // A new amount, and this time the person leaves.
    went.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "See Flour" }));
    expect(went).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect(went).toHaveBeenCalledWith("item/flour");
    expect(server.sent("/kitchen/stock/used")).toHaveLength(1);
  });

  it("does not ask when stock is thrown away or moved", async () => {
    fakeServer(answers);
    const { went, go } = router();
    render(<Movement kind="wasted" itemId="flour" company={company as never} go={go} />);
    await screen.findByRole("button", { name: "More kg" });
    fireEvent.click(screen.getByRole("button", { name: "More kg" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(went).toHaveBeenCalledWith("home");
  });
});

describe("a barcode that knows its pack", () => {
  it("adds that pack to a delivery each time it is scanned, and sends the total in the item's unit", async () => {
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": {
        body: [
          { code: "5410000000028", ingredientId: "ing-flour", ingredient: "Flour", packQty: 25000, packUnit: "g" },
          { code: "5410000000011", ingredientId: "ing-flour", ingredient: "Flour", packQty: null, packUnit: null },
        ],
      },
      "GET /kitchen/stock/waste-reasons": { body: [] },
      "POST /kitchen/stock/used": { body: { moves: [], short: [] } },
    });
    render(<Movement kind="received" company={company as never} go={() => {}} />);
    const scan = async (code: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Find by barcode" }));
      const field = screen.getByLabelText("Barcode on the pack");
      fireEvent.change(field, { target: { value: code } });
      fireEvent.keyDown(field, { key: "Enter" });
    };
    await scan("5410000000028");
    await waitFor(() => expect(screen.getByRole("button", { name: "Put it in stock" })).toBeTruthy());
    await scan("5410000000028");
    // A code with no pack only picks the item: the amount stays.
    await scan("5410000000011");
    fireEvent.click(await screen.findByRole("button", { name: "Put it in stock" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/used")).toHaveLength(1));
    expect(server.sent("/kitchen/stock/used")[0]!.body).toMatchObject({ kind: "received", ingredientId: "ing-flour", unit: "kg", qty: 50 });
  });

  it("reads the weight from a label scale's code when the business uses one", async () => {
    const withCheck = (body12: string) => {
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += Number(body12[i]) * (i % 2 ? 3 : 1);
      return body12 + String((10 - (sum % 10)) % 10);
    };
    const server = fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/barcodes": {
        body: [{ code: "2123456", ingredientId: "ing-flour", ingredient: "Flour", packQty: null, packUnit: null }],
      },
      "GET /kitchen/barcodes/scale-labels": { body: { enabled: true, valueDigits: 5, editable: false } },
      "GET /kitchen/stock/waste-reasons": { body: [] },
      "POST /kitchen/stock/used": { body: { moves: [], short: [] } },
    });
    render(<Movement kind="received" company={company as never} go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Find by barcode" }));
    const field = screen.getByLabelText("Barcode on the pack");
    // 1,250 g of flour on the label, the flour counted in kg.
    fireEvent.change(field, { target: { value: withCheck("212345601250") } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Put it in stock" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/used")).toHaveLength(1));
    expect(server.sent("/kitchen/stock/used")[0]!.body).toMatchObject({ ingredientId: "ing-flour", unit: "kg", qty: 1.25 });
  });
});
