import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VendorPapers } from "../src/screens/VendorPapers.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* Supplier statistics, phase 4: the kept papers of a supplier. */
const note = {
  id: "p1",
  kind: "delivery_note",
  filename: "note-12.pdf",
  size: 2048,
  date: "2026-12-12",
  note: "two crates short",
  createdAt: 1,
};

describe("a supplier's kept papers", () => {
  it("lists them with a download, and sends a new one with its kind and date", async () => {
    let list: object[] = [note];
    const server = fakeServer({
      "GET /kitchen/vendors/v1/papers": () => ({ body: list }),
      "POST /kitchen/vendors/v1/papers": () => {
        list = [{ ...note, id: "p2", kind: "contract", filename: "terms.pdf", note: null, date: null }, note];
        return { status: 201, body: { id: "p2" } };
      },
    });
    render(<VendorPapers vendorId="v1" mayAdd />);
    const link = await screen.findByRole("link", { name: "note-12.pdf" });
    expect(link.getAttribute("href")).toBe("/api/kitchen/vendor-papers/p1/file");
    expect(screen.getByText(/Delivery note · .* · two crates short · 2 kB/)).toBeTruthy();
    const form = screen.getByRole("form", { name: "Keep a paper" });
    // Nothing is sent without a file.
    fireEvent.click(within(form).getByRole("button", { name: "Keep this paper" }));
    expect(await screen.findByText("Choose the file first.")).toBeTruthy();
    const file = new File(["%PDF-1.4"], "terms.pdf", { type: "application/pdf" });
    fireEvent.change(within(form).getByLabelText(/Choose a file/), { target: { files: [file] } });
    fireEvent.change(within(form).getByLabelText("What it is"), { target: { value: "contract" } });
    fireEvent.change(within(form).getByLabelText(/Date on it/), { target: { value: "2026-12-01" } });
    fireEvent.click(within(form).getByRole("button", { name: "Keep this paper" }));
    expect(await screen.findByText("terms.pdf is kept.")).toBeTruthy();
    const sent = server.calls.find((c) => c.method === "POST")!;
    expect(sent.path).toBe("/kitchen/vendors/v1/papers?kind=contract&filename=terms.pdf&date=2026-12-01");
    expect(await screen.findByRole("link", { name: "terms.pdf" })).toBeTruthy();
  });

  it("removes one on request, and offers no form or removal to someone who only reads", async () => {
    let list = [note];
    const server = fakeServer({
      "GET /kitchen/vendors/v1/papers": () => ({ body: list }),
      "DELETE /kitchen/vendor-papers/p1": () => {
        list = [];
        return { body: { ok: true } };
      },
    });
    const { unmount } = render(<VendorPapers vendorId="v1" mayAdd />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove note-12.pdf" }));
    expect(await screen.findByText("note-12.pdf is removed.")).toBeTruthy();
    await waitFor(() => expect(screen.getByText("No paper is kept for this supplier yet.")).toBeTruthy());
    expect(server.calls.filter((c) => c.method === "DELETE")).toHaveLength(1);
    unmount();
    list = [note];
    render(<VendorPapers vendorId="v1" mayAdd={false} />);
    await screen.findByRole("link", { name: "note-12.pdf" });
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("form", { name: "Keep a paper" })).toBeNull();
  });
});
