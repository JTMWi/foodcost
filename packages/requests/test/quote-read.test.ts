import { describe, expect, it } from "vitest";
import { deliveryFromCharges, proposeAnswers, quoteWords } from "../src/index.ts";

const f = (description: string, packPriceCents: number, packQty = 1, packUnit = "kg", assumed = false) => ({
  description,
  packPriceCents,
  packQty,
  packUnit,
  assumed,
});

describe("matching a supplier's quote to the request", () => {
  it("compares names by their words, not their sizes or little words", () => {
    expect(quoteWords("Boter, ongezouten 250 g")).toEqual(["boter", "ongezouten"]);
    expect(quoteWords("Farine de blé T55")).toEqual(["farine", "ble"]);
  });

  it("gives each request line its best file line and each file line to one request line only", () => {
    const out = proposeAnswers(
      [
        { id: "a", name: "Olive oil" },
        { id: "b", name: "Olive oil extra virgin" },
        { id: "c", name: "Saffron" },
      ],
      [f("Olive oil extra virgin 5 l", 4200, 5, "l"), f("Olive oil 1 l", 900, 1, "l"), f("Sea salt", 100)],
    );
    expect(out.proposals.map((p) => [p.lineId, p.found])).toEqual([
      ["a", "Olive oil 1 l"],
      ["b", "Olive oil extra virgin 5 l"],
    ]);
    expect(out.missing).toEqual(["Saffron"]);
    expect(out.unused).toEqual(["Sea salt"]);
  });

  it("does not match on a single shared word out of two", () => {
    const out = proposeAnswers([{ id: "a", name: "Brown sugar" }], [f("Brown rice", 300)]);
    expect(out.proposals).toEqual([]);
  });

  it("takes the delivery cost from charge lines that name delivery", () => {
    expect(
      deliveryFromCharges([
        { description: "Transport", unitPrice: 12.5, total: null },
        { description: "Deposit crate", unitPrice: 5, total: 5 },
      ]),
    ).toBe(1250);
    expect(deliveryFromCharges([{ description: "Deposit crate", unitPrice: 5, total: 5 }])).toBeNull();
  });
});
