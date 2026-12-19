import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { QuotesScreen } from "../src/screens/Quotes.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base = {
  "GET /kitchen/quote-contacts": { body: [{ id: "c1", name: "Ann" }] },
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  "GET /kitchen/menu": { body: [{ id: "m1", name: "Lasagne" }] },
  "GET /kitchen/quotes/seller": { body: { name: "Chez Test", address: "", vatNumber: "", email: "", phone: "", footer: "" } },
};

describe("the quotes screen", () => {
  it("lists quotes with their status and total", async () => {
    rememberAccess("owner", ["quote.read", "quote.write", "quote.send"]);
    fakeServer({
      ...base,
      "GET /kitchen/quotes": {
        body: [
          { id: "q1", number: "Q2026-0001", status: "sent", contactName: "Ann", title: null, eventDay: "2027-01-10", totalCents: 56000 },
        ],
      },
    });
    render(<QuotesScreen role="owner" go={() => {}} />);
    expect(await screen.findByText("Q2026-0001 · Ann")).toBeTruthy();
    expect(screen.getByText("Sent · 2027-01-10")).toBeTruthy();
    expect(screen.getByText("560.00")).toBeTruthy();
  });

  it("sends a new quote with a free line in cents and the dish by id", async () => {
    rememberAccess("owner", ["quote.read", "quote.write", "quote.send"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/quotes": { body: [] },
      "POST /kitchen/quotes": { body: { id: "q9" } },
      "GET /kitchen/quotes/q9": { body: null },
    });
    render(<QuotesScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "New quote" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add a free line" }));
    fireEvent.change(await screen.findByLabelText("Words on the quote"), { target: { value: "Room hire" } });
    fireEvent.change(screen.getByLabelText("Price of one (euros)"), { target: { value: "125,50" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Bob" } });
    fireEvent.change(screen.getByLabelText("Customer"), { target: { value: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save quote" }));
    await waitFor(() => expect(server.sent("/kitchen/quotes")).toHaveLength(2));
    const post = server.sent("/kitchen/quotes").find((c) => c.method === "POST")!;
    expect((post.body as { lines: unknown[] }).lines).toEqual([
      { kind: "free", menuItemId: null, name: "Room hire", qty: 1, unitCents: 12550, vatPercent: 12 },
    ]);
    expect((post.body as { contactId: string }).contactId).toBe("c1");
  });

  it("saves who makes the offer", async () => {
    rememberAccess("owner", ["quote.read", "quote.write", "quote.send"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/quotes": { body: [] },
      "PUT /kitchen/quotes/seller": (call) => ({ body: call.body }),
    });
    render(<QuotesScreen role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("VAT number"), { target: { value: "BE0123456789" } });
    fireEvent.click(screen.getByRole("button", { name: "Save your details" }));
    await waitFor(() => expect(server.sent("/kitchen/quotes/seller").some((c) => c.method === "PUT")).toBe(true));
    expect(server.sent("/kitchen/quotes/seller").find((c) => c.method === "PUT")!.body).toMatchObject({
      name: "Chez Test",
      vatNumber: "BE0123456789",
    });
    expect(await screen.findByText("Your details are saved.")).toBeTruthy();
  });

  it("makes the customer's address for a sent quote and says it is shown once", async () => {
    rememberAccess("owner", ["quote.read", "quote.write", "quote.send"]);
    const full = {
      id: "q1",
      number: "Q2026-0001",
      status: "sent",
      contact: { id: "c1", name: "Ann" },
      siteId: "s1",
      audience: "private",
      service: "served",
      title: null,
      eventDay: null,
      guests: null,
      note: null,
      depositPercent: null,
      depositCents: 0,
      lines: [],
      totals: { netCents: 0, vatCents: 0, totalCents: 0 },
      version: 1,
      changedSinceSent: false,
    };
    const server = fakeServer({
      ...base,
      "GET /kitchen/quotes": {
        body: [{ id: "q1", number: "Q2026-0001", status: "sent", contactName: "Ann", title: null, eventDay: null, totalCents: 0 }],
      },
      "GET /kitchen/quotes/q1": { body: full },
      "GET /kitchen/quotes/q1/link": { body: { exists: false, createdAt: null } },
      "POST /kitchen/quotes/q1/link": { body: { path: "/api/quote/abc.def" } },
    });
    render(<QuotesScreen role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /Q2026-0001/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Make the address" }));
    await waitFor(() => expect(server.sent("/kitchen/quotes/q1/link").some((c) => c.method === "POST")).toBe(true));
    expect(await screen.findByText(/http.*\/api\/quote\/abc\.def/)).toBeTruthy();
  });
});
