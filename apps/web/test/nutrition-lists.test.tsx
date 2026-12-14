import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Nutrition } from "@foodcost/costing";
import { NutritionLookup, NutritionSettingsForm } from "../src/screens/Nutrition.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* The food lists built into the app: each is named with its publisher's credit and licence, and has a switch unless it is USDA's. */
const CIQUAL = {
  key: "ciqual",
  name: "Ciqual 2020, the French food composition table",
  credit: "Anses. 2020. Ciqual French food composition table.",
  licence: "Creative Commons Attribution 4.0 (CC BY 4.0)",
  url: "https://zenodo.org/records/4770202",
  published: "2020",
  foods: 2298,
  follows: null,
  enabled: true,
};
const FOUNDATION = {
  key: "usda-foundation",
  name: "USDA FoodData Central, Foundation Foods",
  credit: "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central, Foundation Foods. fdc.nal.usda.gov.",
  licence: "Public domain (CC0 1.0)",
  url: "https://fdc.nal.usda.gov/download-datasets",
  published: "2026-10-29",
  foods: 375,
  follows: "usda",
  enabled: true,
};
const settings = {
  usda: { enabled: true, keySet: false, usingDemoKey: true },
  off: { enabled: true },
  lists: [CIQUAL, FOUNDATION],
  editable: true,
};

describe("nutrition lookup settings", () => {
  it("shows each built-in list with its credit and licence, and saves the switch of a list that has one", async () => {
    const server = fakeServer({
      "GET /kitchen/nutrition/settings": { body: settings },
      "PUT /kitchen/nutrition/settings": { body: { ...settings, lists: [{ ...CIQUAL, enabled: false }, FOUNDATION] } },
    });
    render(<NutritionSettingsForm go={() => {}} />);
    expect(
      await screen.findByText(
        "Anses. 2020. Ciqual French food composition table. Licence: Creative Commons Attribution 4.0 (CC BY 4.0). Version 2020, 2298 foods.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(/Foundation Foods\. fdc\.nal\.usda\.gov\. Licence: Public domain \(CC0 1\.0\)\. Version 2026-10-29, 375 foods\./),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Publisher's page of Ciqual 2020, the French food composition table" }).getAttribute("href"),
    ).toBe(CIQUAL.url);
    // USDA's own list has no switch: it goes with USDA.
    expect(screen.queryByLabelText(FOUNDATION.name)).toBeNull();
    expect(screen.getByText("Used while USDA FoodData Central is in use.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(CIQUAL.name), { target: { value: "off" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/nutrition/settings").filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(server.sent("/kitchen/nutrition/settings").find((c) => c.method === "PUT")!.body).toEqual({
      usda: { enabled: true },
      off: { enabled: true },
      lists: { ciqual: false },
    });
    await waitFor(() => expect((screen.getByLabelText(CIQUAL.name) as HTMLSelectElement).value).toBe("off"));
  });
});

describe("looking a food up", () => {
  it("names the built-in list a food comes from and saves that name with the ingredient, without a second question", async () => {
    const server = fakeServer({
      "GET /kitchen/nutrition/search": {
        body: {
          data: [
            {
              source: "ciqual",
              sourceName: "Ciqual, ANSES",
              id: "20039",
              name: "Leek, raw",
              brand: "",
              type: "Built in",
              nutrition: { energyKcal: 32.3, protein: 1.49 },
              note: "From a list built into the app (Ciqual 2020, the French food composition table): no internet needed.",
            },
          ],
          errors: [],
        },
      },
    });
    const picked: [Nutrition, string][] = [];
    render(<NutritionLookup initial="poireau" onPick={(n, from) => picked.push([n, from])} go={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Ciqual, ANSES · 32 kcal per 100 g")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use this" }));
    await waitFor(() => expect(picked).toHaveLength(1));
    expect(picked[0]).toEqual([
      { energyKcal: 32.3, protein: 1.49, source: { name: "Leek, raw", database: "Ciqual, ANSES", id: "20039" } },
      "Leek, raw (Ciqual, ANSES)",
    ]);
    // Only USDA has a detail to ask for.
    expect(server.calls.map((c) => c.path)).toEqual(["/kitchen/nutrition/search?q=poireau"]);
  });
});
