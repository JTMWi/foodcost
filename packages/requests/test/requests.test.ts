import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  cancelRequest,
  closeRequest,
  copyRequest,
  deleteRequest,
  getRequest,
  listRequests,
  markSent,
  requestPage,
  saveRequest,
  setSupplierStatus,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOW = Date.UTC(2026, 11, 20, 10);
const BY = { userId: "u1" };

for (const target of TARGETS) {
  describe(`price requests on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const refused = async (p: Promise<unknown>) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
    };
    const vendor = (id: string, name: string, email: string | null) =>
      a((s) =>
        s
          .insertInto("vendors", {
            id,
            name,
            contact: null,
            order_email: email,
            notes: null,
            lead_time_days: null,
            min_order_cents: null,
            delivery_cost_cents: null,
            free_delivery_cents: null,
            delivery_days: null,
            order_deadline: null,
            order_days_before: null,
            order_by_minute: null,
            payment_days: null,
            archived_at: null,
            created_at: 0,
          })
          .execute(),
      );
    const input = {
      siteId: "a-site",
      title: "Winter order",
      neededBy: "2026-12-28",
      replyBy: "2026-12-23",
      lines: [
        { name: "Flour", qty: 50, unit: "kg" },
        { name: "Olive oil", qty: 10, unit: "l", packNote: "5 l cans" },
      ],
      vendorIds: ["v1", "v2"],
    };

    beforeAll(async () => {
      const w = await world(target);
      db = w.db;
      close = w.close;
      await vendor("v1", "Bakery Supply", "orders@bakery.example");
      await vendor("v2", "Oil Co", null);
    });
    afterAll(() => close());

    it("saves a draft, numbers it, and keeps another business out", async () => {
      const id = await a((s) => saveRequest(s, input, BY, undefined, NOW));
      const r = await a((s) => getRequest(s, id));
      expect(r.number).toBe("PR2026-0001");
      expect(r.status).toBe("draft");
      expect(r.lines.map((l) => l.name)).toEqual(["Flour", "Olive oil"]);
      expect(r.suppliers.map((s) => s.name).sort()).toEqual(["Bakery Supply", "Oil Co"]);
      await refused(b((s) => getRequest(s, id)));
      expect(await a((s) => listRequests(s))).toHaveLength(1);
    });

    it("refuses unknown units and an empty title", async () => {
      await refused(a((s) => saveRequest(s, { ...input, lines: [{ name: "X", qty: 1, unit: "bucket" }] }, BY, undefined, NOW)));
      await refused(a((s) => saveRequest(s, { ...input, title: " " }, BY, undefined, NOW)));
    });

    it("sends, tracks answers, and the page names only its own supplier", async () => {
      const id = (await a((s) => listRequests(s)))[0]!.id;
      await refused(a((s) => markSent(s, id, ["nobody"], "print", NOW)));
      await a((s) => markSent(s, id, ["v1"], "mailto", NOW));
      const r = await a((s) => getRequest(s, id));
      expect(r.status).toBe("sent");
      expect(r.suppliers.find((x) => x.vendorId === "v1")?.status).toBe("sent");
      expect(r.suppliers.find((x) => x.vendorId === "v2")?.status).toBe("not_sent");
      const page = await a((s) => requestPage(s, id, "v1", "en"));
      expect(Object.keys(page).sort()).toEqual(
        ["email", "from", "language", "lines", "neededBy", "note", "number", "replyBy", "subject", "text", "title", "to"].sort(),
      );
      expect(page.email).toBe("orders@bakery.example");
      expect(page.text).toContain("Flour: 50 kg");
      expect(page.text).not.toContain("Oil Co");
      await a((s) => setSupplierStatus(s, id, "v1", { status: "answered", note: "by phone" }));
      expect((await a((s) => getRequest(s, id))).suppliers.find((x) => x.vendorId === "v1")?.note).toBe("by phone");
    });

    it("changes only dates and note once sent, then closes and copies", async () => {
      const id = (await a((s) => listRequests(s)))[0]!.id;
      await a((s) => saveRequest(s, { ...input, replyBy: "2026-12-24", lines: [] }, BY, id, NOW));
      const r = await a((s) => getRequest(s, id));
      expect(r.replyBy).toBe("2026-12-24");
      expect(r.lines).toHaveLength(2);
      const copy = await a((s) => copyRequest(s, id, BY, NOW));
      expect((await a((s) => getRequest(s, copy))).status).toBe("draft");
      await a((s) => closeRequest(s, id, NOW));
      await refused(a((s) => saveRequest(s, input, BY, id, NOW)));
      await refused(a((s) => deleteRequest(s, id)));
      await a((s) => deleteRequest(s, copy));
      const again = await a((s) => saveRequest(s, input, BY, undefined, NOW));
      await a((s) => cancelRequest(s, again, NOW));
      expect((await a((s) => getRequest(s, again))).status).toBe("cancelled");
    });
  });
}
