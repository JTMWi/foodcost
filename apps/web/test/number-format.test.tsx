import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setNumberFormat } from "@foodcost/ui";
import { money, qty } from "../src/format.ts";
import { BusinessOptions } from "../src/screens/BusinessOptions.tsx";
import { fakeServer } from "./server.ts";

/* Prices as "€ 1,50" (Dutch), "1,50 €" (French) or "€1.50" (English): the business chooses, else the app's language. */
const nbsp = /\s/g;
const plain = (s: string) => s.replace(nbsp, " ");

afterEach(() => {
  cleanup();
  setNumberFormat("");
  vi.unstubAllGlobals();
});

describe("writing prices", () => {
  it("follows the business's choice in each style", () => {
    setNumberFormat("nl");
    expect(plain(money(150, "EUR"))).toBe("€ 1,50");
    setNumberFormat("fr");
    expect(plain(money(150, "EUR"))).toBe("1,50 €");
    expect(plain(money(123450, "EUR"))).toBe("1 234,50 €");
    setNumberFormat("en");
    expect(money(150, "EUR")).toBe("€1.50");
    expect(qty(1234.5678)).toBe("1,234.568");
    setNumberFormat("nl");
    expect(qty(1234.5678)).toBe("1.234,568");
  });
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
    expect(plain(money(150, "EUR"))).toBe("€ 1,50");
  });
});
