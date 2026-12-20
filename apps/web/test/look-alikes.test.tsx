import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lookAlikes, likeness } from "../src/lookalikes.ts";
import { LookAlikes } from "../src/screens/LookAlikes.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const i = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  groupId: null,
  kind: "food",
  vendorName: null,
  ...extra,
});

describe("names that look alike", () => {
  it("ignores case, accents, plurals, order and small words", () => {
    expect(likeness("Crème fraîche")).toBe(likeness("creme fraiche"));
    expect(likeness("Crushed tomatoes")).toBe(likeness("Tomato, crushed"));
    expect(likeness("Salt of the earth")).toBe(likeness("earth salt"));
    expect(likeness("Berries")).toBe(likeness("berry"));
    expect(likeness("Glass")).not.toBe(likeness("Glas"));
  });

  it("lists look-alikes, leaves grouped ones and supplies out, and never changes anything", () => {
    const list = [
      i("1", "Crushed tomatoes"),
      i("2", "Tomato, crushed"),
      i("3", "Butter", { groupId: "g" }),
      i("4", "butter", { groupId: "g" }),
      i("5", "Soap"),
      i("6", "Soaps", { kind: "supply" }),
      i("7", "Basil"),
    ];
    expect(lookAlikes(list).map((g) => g.map((x) => x.id))).toEqual([["1", "2"]]);
  });

  it("shows each group with links to open its ingredients", async () => {
    const server = fakeServer({
      "GET /kitchen/ingredients": {
        body: [i("1", "Crushed tomatoes"), i("2", "Tomato, crushed", { vendorName: "Metro" }), i("3", "Basil")],
      },
    });
    render(<LookAlikes go={() => {}} role="owner" />);
    expect(await screen.findByRole("link", { name: /Crushed tomatoes/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Tomato, crushed/ }).getAttribute("href")).toBe("#prices/2");
    expect(screen.queryByRole("link", { name: /Basil/ })).toBeNull();
    expect(screen.getByText("1 name to check")).toBeTruthy();
    expect(server.calls.every((c) => c.method === "GET")).toBe(true);
  });

  it("looks at what a merge moves, then merges only after a confirmation", async () => {
    const preview = {
      keep: { id: "1", name: "Crushed tomatoes" },
      remove: { id: "2", name: "Tomato, crushed" },
      recipeLines: 2,
      dishParts: 0,
      addons: 0,
      stockItems: 1,
      barcodes: 1,
      invoiceWordings: 0,
      packs: 0,
      orderLines: 0,
      stockClashes: [],
    };
    const server = fakeServer({
      "GET /kitchen/ingredients": { body: [i("1", "Crushed tomatoes"), i("2", "Tomato, crushed")] },
      "POST /kitchen/ingredients/merge": (call) => ({ body: (call.body as { preview?: boolean }).preview ? preview : { batchId: "b1" } }),
    });
    render(<LookAlikes go={() => {}} role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Merge into Crushed tomatoes" }));
    expect(await screen.findByText("2 recipe lines")).toBeTruthy();
    expect(screen.getByText("1 barcode")).toBeTruthy();
    expect(server.calls.filter((c) => c.method === "POST")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Merge" }));
    await screen.findByText(/Merged|No names look alike|name to check/);
    const posts = server.calls.filter((c) => c.method === "POST");
    expect(posts).toHaveLength(2);
    expect(posts[1]!.body).toEqual({ keepId: "1", removeId: "2" });
  });

  it("offers no merge to someone who may not change prices", async () => {
    fakeServer({ "GET /kitchen/ingredients": { body: [i("1", "Crushed tomatoes"), i("2", "Tomato, crushed")] } });
    render(<LookAlikes go={() => {}} role="viewer" />);
    await screen.findByRole("link", { name: /Crushed tomatoes/ });
    expect(screen.queryByRole("button", { name: /Merge into/ })).toBeNull();
  });
});
