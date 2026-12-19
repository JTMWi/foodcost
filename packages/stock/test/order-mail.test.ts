import { describe, expect, it } from "vitest";
import { orderMail, type Order } from "../src/index.ts";

const order = (over: Partial<Order> = {}): Order => ({
  id: "o1",
  siteId: "s1",
  vendorId: "v1",
  vendorName: "Miller",
  status: "draft",
  note: "Before 9",
  sentVia: null,
  createdAt: 0,
  createdBy: null,
  orderedAt: null,
  orderedBy: null,
  closedAt: null,
  closedBy: null,
  siteName: "Zuid",
  lines: [
    { id: "l1", ingredientId: "i1", name: "Flour", sku: "F-25", packs: 3, packQty: 25, packUnit: "kg", receivedPacks: 0 },
    { id: "l2", ingredientId: "i2", name: "Eggs", sku: null, packs: 2.5, packQty: 1, packUnit: "each", receivedPacks: 0 },
  ],
  ...over,
});

describe("the mail that carries an order", () => {
  it("lists the lines with the supplier's article numbers, the note and who it is from, and no price", () => {
    const m = orderMail(order({ lines: order().lines.map((l) => ({ ...l, packPriceCents: 999 })), totalCents: 5000 }), {
      business: "Bistro",
      person: null,
    });
    expect(m.subject).toBe("Order from Bistro for Zuid");
    expect(m.body).toBe(
      ["Order for Miller", "", "Deliver to: Zuid", "3 x 25 kg  Flour (F-25)", "2.5  Eggs", "", "Before 9", "", "Thank you,", "Bistro"].join(
        "\n",
      ),
    );
    expect(m.body).not.toMatch(/999|5000|50/);
  });

  it("gives a part for each site when orders go out together", () => {
    const other = order({ id: "o2", siteId: "s2", siteName: "Noord", note: null, lines: [order().lines[0]!] });
    const m = orderMail(order({ together: [{ ...other, siteName: "Noord" }] }), { business: "Bistro", person: "Sam" });
    expect(m.subject).toBe("Order from Bistro");
    expect(m.body).toContain("Deliver to: Zuid");
    expect(m.body).toContain("Deliver to: Noord");
    expect(m.body.endsWith("Thank you,\nSam\nBistro")).toBe(true);
  });

  it("keeps a typed name from starting a new line or a new header", () => {
    const m = orderMail(order({ vendorName: "Miller\r\nBcc: x@y.example", siteName: "Zuid\nBcc: z" }), {
      business: "Bis\ntro\r\nBcc: a",
      person: null,
    });
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.body.split("\n").filter((l) => l.startsWith("Bcc"))).toEqual([]);
  });
});
