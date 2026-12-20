import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "@foodcost/ui";
import { IngredientBarcodes } from "../src/screens/Barcodes.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
});

describe("barcodes on an ingredient", () => {
  it("says which pack and supplier a code is on, and sends them with a new code", async () => {
    const server = fakeServer({
      "GET /kitchen/barcodes": {
        body: [
          {
            id: "b1",
            code: "5410000000011",
            ingredientId: "rice",
            ingredient: "Rice",
            label: null,
            internal: false,
            packId: null,
            vendorId: null,
          },
        ],
      },
      "GET /kitchen/packs": { body: [{ id: "p25", ingredientId: "rice", qty: 25, unit: "kg" }] },
      "GET /kitchen/vendors": { body: [{ id: "v1", name: "Rice Co", archived: false }] },
      "PUT /kitchen/barcodes/b1": { body: { id: "b1", packId: "p25" } },
      "POST /kitchen/barcodes": { status: 201, body: { id: "b2" } },
    });
    render(<IngredientBarcodes ingredientId="rice" />);
    const pack = await screen.findByLabelText("Pack that 5410000000011 is on");
    expect((pack as HTMLSelectElement).value).toBe("");
    fireEvent.change(pack, { target: { value: "p25" } });
    await waitFor(() => expect(server.sent("/kitchen/barcodes/b1")[0]?.body).toEqual({ packId: "p25" }));
    fireEvent.change(screen.getByLabelText("Supplier of 5410000000011"), { target: { value: "v1" } });
    await waitFor(() => expect(server.sent("/kitchen/barcodes/b1")[1]?.body).toEqual({ vendorId: "v1" }));

    // The next code is made for the chosen pack and supplier.
    fireEvent.change(screen.getByLabelText("The next code is on"), { target: { value: "p25" } });
    fireEvent.change(screen.getByLabelText("The next code is from"), { target: { value: "v1" } });
    fireEvent.click(screen.getByRole("button", { name: "Make an in-store code" }));
    await waitFor(() => expect(server.sent("/kitchen/barcodes").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/barcodes").find((c) => c.method === "POST")!.body).toEqual({
      ingredientId: "rice",
      code: null,
      packId: "p25",
      vendorId: "v1",
    });
  });

  it("offers no pack or supplier choice while the ingredient has one pack and there are no suppliers", async () => {
    fakeServer({
      "GET /kitchen/barcodes": {
        body: [{ id: "b1", code: "5410000000011", ingredientId: "rice", ingredient: "Rice", label: null, internal: false }],
      },
      "GET /kitchen/packs": { body: [] },
      "GET /kitchen/vendors": { body: [] },
    });
    render(<IngredientBarcodes ingredientId="rice" />);
    await screen.findByText("5410000000011");
    expect(screen.queryByLabelText("Pack that 5410000000011 is on")).toBeNull();
    expect(screen.queryByLabelText("Supplier of 5410000000011")).toBeNull();
  });
});
