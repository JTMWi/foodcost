import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { RequestsScreen } from "../src/screens/Requests.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base = {
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
  "GET /kitchen/ingredients": { body: [{ id: "i1", name: "Flour", vendorId: "v1", pack: { unit: "kg" } }] },
  "GET /kitchen/vendors": {
    body: [
      { id: "v1", name: "Bakery Supply" },
      { id: "v2", name: "Oil Co" },
    ],
  },
};

describe("the price requests screen", () => {
  it("lists requests with how many suppliers answered", async () => {
    rememberAccess("owner", ["request.read", "request.write"]);
    fakeServer({
      ...base,
      "GET /kitchen/price-requests": {
        body: [
          {
            id: "r1",
            number: "PR2026-0001",
            status: "sent",
            title: "Winter",
            replyBy: "2026-12-23",
            lineCount: 2,
            supplierCount: 2,
            answeredCount: 1,
          },
        ],
      },
    });
    render(<RequestsScreen role="owner" />);
    expect(await screen.findByText("PR2026-0001 · Winter")).toBeTruthy();
    expect(screen.getByText("Sent · 1 of 2 suppliers answered")).toBeTruthy();
  });

  it("sends the ingredient by id, the supplier of the ingredient ticked", async () => {
    rememberAccess("owner", ["request.read", "request.write"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/price-requests": { body: [] },
      "POST /kitchen/price-requests": { body: { id: "r9" } },
      "GET /kitchen/price-requests/r9": { body: null },
    });
    render(<RequestsScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "New price request" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add an ingredient" }));
    fireEvent.change(await screen.findByLabelText("Ingredient"), { target: { value: "i1" } });
    fireEvent.change(screen.getByLabelText("How much"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("What is it for"), { target: { value: "Winter" } });
    expect((screen.getByLabelText("Bakery Supply") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("Oil Co") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save price request" }));
    await waitFor(() => expect(server.sent("/kitchen/price-requests").some((c) => c.method === "POST")).toBe(true));
    const post = server.sent("/kitchen/price-requests").find((c) => c.method === "POST")!;
    expect(post.body).toMatchObject({
      siteId: "s1",
      title: "Winter",
      lines: [{ ingredientId: "i1", name: "Flour", qty: 50, unit: "kg" }],
      vendorIds: ["v1"],
    });
  });

  it("marks an empty title red, says so, and sends nothing until it is filled in", async () => {
    rememberAccess("owner", ["request.read", "request.write"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/price-requests": { body: [] },
      "POST /kitchen/price-requests": { body: { id: "r9" } },
      "GET /kitchen/price-requests/r9": { body: null },
    });
    render(<RequestsScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "New price request" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add an ingredient" }));
    fireEvent.change(await screen.findByLabelText("Ingredient"), { target: { value: "i1" } });
    fireEvent.change(screen.getByLabelText("How much"), { target: { value: "50" } });
    const title = screen.getByLabelText("What is it for") as HTMLInputElement;
    expect(title.getAttribute("aria-required")).toBe("true");
    expect(title.getAttribute("placeholder")).toBe("(required)");
    expect(title.getAttribute("aria-invalid")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save price request" }));
    expect(await screen.findByText("What is it for is required")).toBeTruthy();
    expect(title.getAttribute("aria-invalid")).toBe("true");
    expect(title.getAttribute("aria-describedby")).toBeTruthy();
    expect(server.sent("/kitchen/price-requests").some((c) => c.method === "POST")).toBe(false);
    fireEvent.change(title, { target: { value: "Winter" } });
    expect(screen.queryByText("What is it for is required")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save price request" }));
    await waitFor(() => expect(server.sent("/kitchen/price-requests").some((c) => c.method === "POST")).toBe(true));
  });

  it("types in an answer by pack and price in cents, and shows the cheapest side by side", async () => {
    rememberAccess("owner", ["request.read", "request.write", "stock.setup"]);
    const full = {
      id: "r1",
      number: "PR2026-0001",
      status: "sent",
      siteId: "s1",
      title: "Winter",
      neededBy: null,
      replyBy: null,
      note: null,
      lines: [{ id: "l1", ingredientId: "i1", name: "Flour", qty: 100, unit: "kg", packNote: null }],
      suppliers: [{ vendorId: "v1", name: "Bakery Supply", status: "sent", note: null, email: null }],
    };
    const server = fakeServer({
      ...base,
      "GET /kitchen/price-requests": {
        body: [
          {
            id: "r1",
            number: "PR2026-0001",
            status: "sent",
            title: "Winter",
            replyBy: null,
            lineCount: 1,
            supplierCount: 1,
            answeredCount: 0,
          },
        ],
      },
      "GET /kitchen/price-requests/r1": { body: full },
      "GET /kitchen/price-requests/r1/answers/v1": {
        body: {
          terms: { deliveryCostCents: null, minOrderCents: null, freeDeliveryCents: null, daysToPay: null, validUntil: null },
          lines: [],
        },
      },
      "PUT /kitchen/price-requests/r1/answers/v1": { body: { ok: true } },
      "POST /kitchen/price-requests/r1/read/v1": {
        body: {
          proposals: [{ lineId: "l1", found: "Flour T55 25 kg", packQty: 25, packUnit: "kg", packPriceCents: 3150, assumed: false }],
          missing: [],
          unused: [],
          deliveryCostCents: 1250,
          warnings: [],
        },
      },
      "GET /kitchen/price-requests/r1/compare": {
        body: {
          lines: [
            {
              lineId: "l1",
              name: "Flour",
              qty: 100,
              unit: "kg",
              todayUnitCents: 130,
              offers: [
                {
                  vendorId: "v1",
                  available: true,
                  packQty: 25,
                  packUnit: "kg",
                  packPriceCents: 3000,
                  unitCents: 120,
                  packs: 4,
                  lineCents: 12000,
                  leadTimeDays: null,
                  alternative: null,
                  againstTodayPercent: -7.7,
                  cheapest: true,
                },
              ],
            },
          ],
          suppliers: [
            {
              vendorId: "v1",
              name: "Bakery Supply",
              priced: 1,
              goodsCents: 12000,
              deliveryCents: 0,
              totalCents: 12000,
              complete: true,
              belowMinimum: false,
              freeDelivery: false,
              terms: { daysToPay: null, validUntil: null },
            },
          ],
          bestSingle: { vendorId: "v1", totalCents: 12000 },
          bestMix: { picks: { l1: "v1" }, totalCents: 12000, deliveryCents: 0, suppliers: ["v1"], unpriced: [] },
          mixSavesCents: 0,
        },
      },
    });
    render(<RequestsScreen role="owner" />);
    fireEvent.click(await screen.findByText("PR2026-0001 · Winter"));
    expect(await screen.findByText(/1\.20 per kg · cheapest/)).toBeTruthy();
    expect(screen.getByText(/4 x 25 kg = 120\.00/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Type in the answer from Bakery Supply" }));
    fireEvent.change(await screen.findByLabelText("Flour: size of one pack"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Flour: price of one pack (euros)"), { target: { value: "30,00" } });
    fireEvent.change(screen.getByLabelText("Delivery cost (euros)"), { target: { value: "10" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the answer" }));
    await waitFor(() => expect(server.sent("/kitchen/price-requests/r1/answers/v1").some((c) => c.method === "PUT")).toBe(true));
    const put = server.sent("/kitchen/price-requests/r1/answers/v1").find((c) => c.method === "PUT")!;
    expect(put.body).toMatchObject({
      terms: { deliveryCostCents: 1000 },
      lines: [{ lineId: "l1", available: true, packQty: 25, packUnit: "kg", packPriceCents: 3000 }],
    });
  });

  it("fills the answer from a quote file for the person to check, and marks those lines as read when saved", async () => {
    rememberAccess("owner", ["request.read", "request.write", "stock.setup"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/price-requests": {
        body: [
          {
            id: "r1",
            number: "PR2026-0001",
            status: "sent",
            title: "Winter",
            replyBy: null,
            lineCount: 1,
            supplierCount: 1,
            answeredCount: 0,
          },
        ],
      },
      "GET /kitchen/price-requests/r1": {
        body: {
          id: "r1",
          number: "PR2026-0001",
          status: "sent",
          siteId: "s1",
          title: "Winter",
          neededBy: null,
          replyBy: null,
          note: null,
          lines: [{ id: "l1", ingredientId: "i1", name: "Flour", qty: 100, unit: "kg", packNote: null }],
          suppliers: [{ vendorId: "v1", name: "Bakery Supply", status: "sent", note: null, email: null }],
        },
      },
      "GET /kitchen/price-requests/r1/answers/v1": {
        body: {
          terms: { deliveryCostCents: null, minOrderCents: null, freeDeliveryCents: null, daysToPay: null, validUntil: null },
          lines: [],
        },
      },
      "GET /kitchen/price-requests/r1/compare": { body: { lines: [], suppliers: [], bestSingle: null, bestMix: null, mixSavesCents: 0 } },
      "PUT /kitchen/price-requests/r1/answers/v1": { body: { ok: true } },
      "POST /kitchen/price-requests/r1/read/v1": {
        body: {
          proposals: [{ lineId: "l1", found: "Flour T55 25 kg", packQty: 25, packUnit: "kg", packPriceCents: 3150, assumed: false }],
          missing: [],
          unused: [],
          deliveryCostCents: 1250,
          warnings: [],
        },
      },
    });
    render(<RequestsScreen role="owner" />);
    fireEvent.click(await screen.findByText("PR2026-0001 · Winter"));
    fireEvent.click(await screen.findByRole("button", { name: "Type in the answer from Bakery Supply" }));
    const file = new File(["Description;Price\nFlour T55 25 kg;31,50"], "quote.csv", { type: "text/csv" });
    fireEvent.change(await screen.findByLabelText("Read a quote file"), { target: { files: [file] } });
    expect(await screen.findByText("Found 1 of 1 lines. Check each one before you save.")).toBeTruthy();
    expect((screen.getByLabelText("Flour: price of one pack (euros)") as HTMLInputElement).value).toBe("31.50");
    expect((screen.getByLabelText("Delivery cost (euros)") as HTMLInputElement).value).toBe("12.50");
    fireEvent.click(screen.getByRole("button", { name: "Save the answer" }));
    await waitFor(() => expect(server.sent("/kitchen/price-requests/r1/answers/v1").some((c) => c.method === "PUT")).toBe(true));
    const put = server.sent("/kitchen/price-requests/r1/answers/v1").find((c) => c.method === "PUT")!;
    expect(put.body).toMatchObject({ lines: [{ lineId: "l1", packQty: 25, packPriceCents: 3150, source: "read" }] });
  });

  it("shows what the quoted prices would change before using them, and sends nothing in the preview", async () => {
    rememberAccess("owner", ["request.read", "request.write", "price.write", "stock.setup"]);
    const server = fakeServer({
      ...base,
      "GET /kitchen/price-requests": {
        body: [
          {
            id: "r1",
            number: "PR2026-0001",
            status: "sent",
            title: "Winter",
            replyBy: null,
            lineCount: 1,
            supplierCount: 1,
            answeredCount: 1,
          },
        ],
      },
      "GET /kitchen/price-requests/r1": {
        body: {
          id: "r1",
          number: "PR2026-0001",
          status: "sent",
          siteId: "s1",
          title: "Winter",
          neededBy: null,
          replyBy: null,
          note: null,
          lines: [{ id: "l1", ingredientId: "i1", name: "Flour", qty: 100, unit: "kg", packNote: null }],
          suppliers: [{ vendorId: "v1", name: "Bakery Supply", status: "answered", note: null, email: null }],
        },
      },
      "GET /kitchen/price-requests/r1/compare": {
        body: {
          lines: [],
          suppliers: [
            {
              vendorId: "v1",
              name: "Bakery Supply",
              priced: 1,
              goodsCents: 12000,
              deliveryCents: 0,
              totalCents: 12000,
              complete: true,
              belowMinimum: false,
              freeDelivery: false,
              terms: { daysToPay: null, validUntil: null },
            },
          ],
          bestSingle: { vendorId: "v1", totalCents: 12000 },
          bestMix: { picks: { l1: "v1" }, totalCents: 12000, deliveryCents: 0, suppliers: ["v1"], unpriced: [] },
          mixSavesCents: 0,
        },
      },
      "POST /kitchen/price-requests/r1/use-prices": {
        body: { summary: { ingredients: 1, recipes: 2, menuItems: 3, recipesCostUp: 0, recipesCostDown: 2 }, leftOut: [], dryRun: true },
      },
    });
    render(<RequestsScreen role="owner" />);
    fireEvent.click(await screen.findByText("PR2026-0001 · Winter"));
    fireEvent.click(await screen.findByRole("button", { name: "Use these prices" }));
    expect(await screen.findByText(/changes the price of 1 ingredient\. Recipes: 2 affected, 0 dearer and 2 cheaper/)).toBeTruthy();
    const first = server.sent("/kitchen/price-requests/r1/use-prices");
    expect(first).toHaveLength(1);
    expect(first[0]!.body).toMatchObject({ dryRun: true });
    fireEvent.click(screen.getAllByRole("button", { name: "Use these prices" })[0]!);
    await waitFor(() => expect(server.sent("/kitchen/price-requests/r1/use-prices")).toHaveLength(2));
    expect(server.sent("/kitchen/price-requests/r1/use-prices")[1]!.body).toMatchObject({ setSupplier: false });
  });
});
