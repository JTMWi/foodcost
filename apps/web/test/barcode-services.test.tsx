import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BarcodeServicesForm } from "../src/screens/Barcodes.tsx";
import { clearToasts } from "@foodcost/ui";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
});

const services = {
  editable: true,
  services: [
    { id: "off", name: "Open Food Facts", needsKey: false, site: "", note: "Free.", enabled: true },
    { id: "upcitemdb", name: "UPCitemdb", needsKey: false, site: "", note: "Limited.", enabled: true, keySet: false },
  ],
};

describe("barcode services", () => {
  it("shows what a test found beside its own button, and says why one failed", async () => {
    const server = fakeServer({
      "GET /kitchen/barcodes/services": { body: services },
      "POST /kitchen/barcodes/services/off/test": { body: { ok: true, ms: 120, found: true, product: "Nutella" } },
      "POST /kitchen/barcodes/services/upcitemdb/test": { body: { ok: false, ms: 5, error: "The key was refused." } },
    });
    render(<BarcodeServicesForm go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Test Open Food Facts" }));
    expect(await screen.findByText(/Open Food Facts answered in 120 ms and knows the test code \(Nutella\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Test UPCitemdb" }));
    expect(await screen.findByText("UPCitemdb didn't work: The key was refused.")).toBeTruthy();
    expect(server.sent("/kitchen/barcodes/services/off/test")).toHaveLength(1);
  });

  it("says a test could not run when there is no answer", async () => {
    fakeServer({
      "GET /kitchen/barcodes/services": { body: services },
      "POST /kitchen/barcodes/services/off/test": { status: 500, body: { error: "Down." } },
    });
    render(<BarcodeServicesForm go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Test Open Food Facts" }));
    expect(await screen.findByText("Open Food Facts didn't work: Down.")).toBeTruthy();
  });

  it("explains the order, and confirms Save next to the button", async () => {
    fakeServer({ "GET /kitchen/barcodes/services": { body: services }, "PUT /kitchen/barcodes/services": { body: services } });
    render(<BarcodeServicesForm go={() => {}} />);
    expect(await screen.findByText(/asked from the top down/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ask UPCitemdb earlier" }).textContent).toBe("Ask earlier");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/^Saved\./));
  });

  it("saves how the label scale writes its codes", async () => {
    const server = fakeServer({
      "GET /kitchen/barcodes/services": { body: services },
      "GET /kitchen/barcodes/scale-labels": { body: { enabled: false, valueDigits: 5, editable: true } },
      "PUT /kitchen/barcodes/scale-labels": { body: { enabled: true, valueDigits: 4, editable: true } },
    });
    render(<BarcodeServicesForm go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Read label codes"), { target: { value: "yes" } });
    fireEvent.change(screen.getByLabelText("Weight on the label"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Save label scale" }));
    const puts = () => server.sent("/kitchen/barcodes/scale-labels").filter((c) => c.method === "PUT");
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]!.body).toEqual({ enabled: true, valueDigits: 4 });
  });
});
