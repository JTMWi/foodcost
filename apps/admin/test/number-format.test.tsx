import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setNumberFormat } from "@foodcost/ui";
import { BusinessOptions } from "../src/screens/BusinessOptions.tsx";
import { fakeServer } from "./server.ts";

/* The business chooses how numbers are written; the choice is used straight away. */
const plain = (s: string) => s.replace(/\s/g, " ");

afterEach(() => {
  cleanup();
  setNumberFormat("");
  vi.unstubAllGlobals();
});

describe("number format option", () => {
  it("is offered with an example of each style, saved, and used straight away", async () => {
    const server = fakeServer({
      "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", numberFormat: "" } },
      "PUT /kitchen/options": (call) => ({ body: { historyKeepMonths: 12, timeZone: "Europe/Brussels", ...(call.body as object) } }),
    });
    render(<BusinessOptions />);
    const choice = (await screen.findByLabelText("Number format")) as HTMLSelectElement;
    expect(Array.from(choice.options).map((o) => plain(o.textContent ?? ""))).toEqual([
      "Like the app's language",
      "Dutch: € 1.234,50",
      "French: 1 234,50 €",
      "English: €1,234.50",
    ]);
    fireEvent.change(choice, { target: { value: "nl" } });
    fireEvent.click(screen.getByRole("button", { name: "Save options" }));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/options").at(-1)!.body).toMatchObject({ numberFormat: "nl" });
    expect(plain(new Intl.NumberFormat("nl", { style: "currency", currency: "EUR" }).format(1.5))).toBe("€ 1,50");
  });
});
