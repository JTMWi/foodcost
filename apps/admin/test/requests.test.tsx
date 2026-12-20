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
});
