import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScanScreen } from "../src/screens/Barcodes.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* Throwing something away after a scan: the server wants a reason, so the screen asks for one. */
describe("scanning something that was thrown away", () => {
  it("asks why, and sends the reason", async () => {
    const server = fakeServer({
      "GET /kitchen/barcodes/lookup": {
        body: {
          code: "2000000000008",
          known: true,
          barcode: { id: "b1", code: "2000000000008", ingredientId: "i1", ingredient: "Flour", label: null, internal: false },
        },
      },
      "GET /kitchen/stock": {
        body: {
          locations: [{ id: "dry", name: "Dry store" }],
          items: [{ id: "s1", ingredientId: "i1", name: "Flour", unit: "kg", levels: { dry: 5 }, total: 5 }],
        },
      },
      "GET /kitchen/stock/waste-reasons": { body: ["Spoiled", "Other"] },
      "POST /kitchen/stock/used": { status: 201, body: { moves: [{ qty: 1, unit: "kg" }], short: [], skipped: [], problems: [] } },
    });
    render(<ScanScreen role="owner" currency="EUR" go={() => {}} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "2000000000008" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    fireEvent.change(await screen.findByLabelText("What happened"), { target: { value: "wasted" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose why it was thrown away.")).toBeTruthy();
    expect(server.sent("/kitchen/stock/used")).toHaveLength(0);
    await waitFor(() => expect((screen.getByLabelText("Why") as HTMLSelectElement).options.length).toBe(3));
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Spoiled" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/stock/used")).toHaveLength(1));
    expect(server.sent("/kitchen/stock/used")[0]!.body).toMatchObject({ kind: "wasted", ingredientId: "i1", qty: 1, reason: "Spoiled" });
  });
});
