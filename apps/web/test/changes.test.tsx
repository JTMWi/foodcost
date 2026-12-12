import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangesScreen } from "../src/screens/Changes.tsx";
import { fakeServer } from "./server.ts";

/* You > Changes: the list of saves, undo for those who may, and the way back to You. */
const save = (batchId: string, patch: object = {}) => ({
  batchId,
  seq: 1,
  at: Date.UTC(2027, 0, 4, 12),
  by: "Sam",
  source: "app",
  op: "update",
  labels: ["Shift on 2027-01-04, 18:00 to 23:00"],
  entities: ["shifts"],
  changes: 1,
  undone: false,
  isUndo: false,
  ...patch,
});
const saves = [
  save("b3", { seq: 3, op: "create", labels: ["Person Bo", "Position Bartender"] }),
  save("b2", { seq: 2, undone: true }),
  save("b1", { seq: 1, isUndo: true }),
];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the list of changes", () => {
  it("has a way back to You, also where the bar at the bottom has little else", async () => {
    fakeServer({ "GET /kitchen/history/saves": { body: saves } });
    render(<ChangesScreen role="owner" />);
    expect(await screen.findByText("Added Person Bo and 1 more")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to your account" }).getAttribute("href")).toBe("#account");
  });

  it("offers undo only for a save that isn't undone and isn't an undo itself, and sends it", async () => {
    const server = fakeServer({ "GET /kitchen/history/saves": { body: saves }, "POST /kitchen/history/b3/undo": { body: {} } });
    render(<ChangesScreen role="owner" />);
    await screen.findByText("Added Person Bo and 1 more");
    expect(screen.getAllByRole("button", { name: "Undo" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(server.sent("/kitchen/history/b3/undo")).toHaveLength(1));
    expect(await screen.findByRole("status")).toBeTruthy();
    // The list is read again after the undo.
    expect(server.sent("/kitchen/history/saves")).toHaveLength(2);
  });

  it("shows someone who may not change things the list without undo", async () => {
    fakeServer({ "GET /kitchen/history/saves": { body: saves } });
    render(<ChangesScreen role="cook" />);
    await screen.findByText("Added Person Bo and 1 more");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("asks for older saves from where the list ends", async () => {
    const full = Array.from({ length: 50 }, (_, i) => save(`p${i}`, { seq: 100 - i }));
    const server = fakeServer({
      "GET /kitchen/history/saves": (call) => ({ body: call.path.includes("before=") ? [save("old", { seq: 5 })] : full }),
    });
    render(<ChangesScreen role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Show older" }));
    // The fiftieth save shown has seq 51.
    await waitFor(() => expect(server.calls.at(-1)!.path).toBe("/kitchen/history/saves?limit=50&before=51"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Show older" })).toBeNull());
  });
});
