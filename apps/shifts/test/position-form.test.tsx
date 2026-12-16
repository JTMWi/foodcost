import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PositionForm } from "../src/screens/Positions.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("a position's colour", () => {
  it("shows the colour it has among the ten, and sends the one chosen with the name", async () => {
    const server = fakeServer({
      "GET /kitchen/positions": { body: [{ id: "c1", name: "Cook", archived: false, color: 4, people: 2 }] },
      "PATCH /kitchen/positions/c1": { body: {} },
    });
    const go = vi.fn();
    render(<PositionForm id="c1" go={go} />);
    const colours = await screen.findAllByRole("radio");
    expect(colours.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Red",
      "Orange",
      "Ochre",
      "Green",
      "Teal",
      "Blue",
      "Indigo",
      "Purple",
      "Pink",
      "Grey",
    ]);
    expect((screen.getByRole("radio", { name: "Green" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Purple" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("positions"));
    expect(server.sent("/kitchen/positions/c1")[0]!.body).toEqual({ name: "Cook", color: 8 });
  });
});
