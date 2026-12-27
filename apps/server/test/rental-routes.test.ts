import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Rental phase 1 (ADR 0044): items, blocks, the availability check, over the routes of a RentOut install. */
let r: Install;
let site = "";
beforeAll(async () => {
  r = await install("rental");
  site = ((await (await r.call("/sites", r.owner)).json()) as { id: string }[])[0]!.id;
}, 60_000);
afterAll(async () => {
  await r.db.close();
  cleanUp();
});

const DAY = 86_400_000;
const start = Date.UTC(2031, 5, 2, 8);

describe("rental items", () => {
  let id = "";
  it("saves an item with its rate card and reads it back", async () => {
    const made = await r.call("/rental/assets", r.owner, "POST", {
      siteId: site,
      name: "Breaker",
      kind: "quantity",
      quantity: 2,
      rates: [{ per: "day", priceCents: 4000 }],
    });
    expect(made.status).toBe(201);
    id = ((await made.json()) as { id: string }).id;
    const one = (await (await r.call(`/rental/assets/${id}`, r.owner)).json()) as { name: string; rates: { per: string }[] };
    expect(one.name).toBe("Breaker");
    expect(one.rates.map((x) => x.per)).toEqual(["day"]);
    expect(await (await r.call("/rental/overview", r.owner)).json()).toMatchObject({ assets: 1 });
  });

  it("says what is wrong in plain words", async () => {
    const res = await r.call("/rental/assets", r.owner, "POST", { siteId: site, name: "", kind: "single" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { field: string }).field).toBe("name");
  });

  it("takes units out for a period and shows it in the check and the calendar", async () => {
    const b = await r.call(`/rental/assets/${id}/blocks`, r.owner, "POST", { from: start, to: start + DAY, qty: 1, reason: "Service" });
    expect(b.status).toBe(201);
    const free = (await (await r.call(`/rental/availability?from=${start}&to=${start + 3_600_000}`, r.owner)).json()) as {
      assetId: string;
      free: number;
    }[];
    expect(free.find((x) => x.assetId === id)?.free).toBe(1);
    const cal = await r.call(`/rental/assets/${id}/calendar?from=2031-06-01&days=5`, r.owner);
    expect(cal.status).toBe(200);
    const blocks = (await (await r.call(`/rental/assets/${id}/blocks`, r.owner)).json()) as { id: string }[];
    expect((await r.call(`/rental/blocks/${blocks[0]!.id}`, r.owner, "DELETE")).status).toBe(200);
  });

  it("archives, restores and deletes", async () => {
    expect((await r.call(`/rental/assets/${id}/archive`, r.owner, "POST", {})).status).toBe(200);
    expect(((await (await r.call("/rental/assets", r.owner)).json()) as unknown[]).length).toBe(0);
    expect((await r.call(`/rental/assets/${id}/restore`, r.owner, "POST", {})).status).toBe(200);
    expect((await r.call(`/rental/assets/${id}`, r.owner, "DELETE")).status).toBe(200);
  });

  it("is closed to a role with no rental switch", async () => {
    expect((await r.call("/rental/assets", r.cook)).status).toBe(403);
    expect((await r.call("/rental/assets", r.cook, "POST", { siteId: site, name: "x", kind: "single" })).status).toBe(403);
  });
});
