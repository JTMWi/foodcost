import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { CONTRACT_VERSION, problems, regionFaults, tillSettingsSchema, type TillSettings } from "@foodcost/till-contract";
import { readyTemplate, standardTemplate } from "../../../packages/ui/src/template.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/* The till's layout field in the contract (ADR 0050, sixth step): the business's template of the kind "till" reaches the hub as
   `layout.regions`, only when the hub says it reads 0.15.0, checked against the same rules the editor shows. */
let both: Install;
let token = "";
let siteId = "";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const json = async <T = Json>(r: Response) => (await r.json()) as T;
const hub = (path: string, extra: Record<string, string> = {}) =>
  both.app.request(`${BASE}/api/till/v1${path}`, { headers: { authorization: `Bearer ${token}`, ...extra } });
const site = async (header?: string) => json<TillSettings>(await hub("/site", header ? { "x-till-contract": header } : {}));

beforeAll(async () => {
  both = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 9).toString("base64")));
  siteId = (await json<{ id: string }[]>(await both.call("/sites", both.owner)))[0]!.id;
  const pair = await json<{ code: string; secret: string }>(await both.app.request(`${BASE}/api/till/v1/pair`, { method: "POST" }));
  expect((await both.call("/tills", both.owner, "POST", { code: pair.code, siteId, name: "Counter" })).status).toBe(201);
  const got = await json<{ token: string }>(
    await both.app.request(`${BASE}/api/till/v1/pair/poll`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret: pair.secret }),
    }),
  );
  token = got.token;
  // The editor is the part `templates`: switched on here so the till template can be saved.
  expect((await both.call("/apps", both.owner, "PUT", { templates: true })).status).toBe(200);
}, 60_000);
afterAll(async () => both.db.close());

describe("the till's regions in the contract", () => {
  it("sends none while the business follows the standard arrangement, and a saved template's places only to a hub that reads 0.15.0", async () => {
    const before = await site(CONTRACT_VERSION);
    expect(problems(tillSettingsSchema, before)).toEqual([]);
    expect(before.layout?.regions).toBeUndefined();
    const ready = readyTemplate("tillFocus");
    expect((await both.call("/template", both.owner, "PUT", ready)).status).toBe(200);
    const told = await site(CONTRACT_VERSION);
    expect(problems(tillSettingsSchema, told)).toEqual([]);
    expect(told.layout?.regions).toEqual(ready.pages.order!.regions);
    expect(told.layout?.preset).toBe("standard");
    for (const width of ["phone", "tablet", "desk"] as const) expect(regionFaults(width, told.layout!.regions![width]!)).toEqual([]);
    // An older hub refuses a field of the layout it does not name, so it is not told.
    expect((await site("0.14.0")).layout?.regions).toBeUndefined();
    expect((await site()).layout?.regions).toBeUndefined();
    // Back to the standard arrangement: nothing is sent again.
    expect((await both.call("/template?kind=till", both.owner, "DELETE")).status).toBe(200);
    expect((await site(CONTRACT_VERSION)).layout?.regions).toBeUndefined();
  });

  it("refuses a till template with blocks, a region under its minimum size, outside the grid or on another", async () => {
    const standard = standardTemplate("till");
    const order = standard.pages.order!;
    const desk = readyTemplate("tillGrid").pages.order!.regions!.desk!;
    const refused = async (sent: unknown, words: string) => {
      const r = await both.call("/template", both.owner, "PUT", sent);
      expect(r.status).toBe(400);
      const j = await json(r);
      expect(j.field).toBe("pages.order");
      expect(j.error).toContain(words);
    };
    await refused({ ...standard, pages: { order: { ...order, body: ["content"] } } }, "no blocks");
    await refused(
      { ...standard, pages: { order: { ...order, regions: { desk: { ...desk, pay: { ...desk.pay, span: 1 } } } } } },
      "at least 2 columns",
    );
    await refused(
      { ...standard, pages: { order: { ...order, regions: { desk: { ...desk, pay: { ...desk.pay, col: 12 } } } } } },
      "inside the grid",
    );
    await refused({ ...standard, pages: { order: { ...order, regions: { desk: { ...desk, pay: { ...desk.pay, row: 5 } } } } } }, "overlap");
    await refused({ ...standard, pages: { order: { ...order, regions: { desk: { products: desk.products } } } } }, "the ticket");
    // A width left out is fine: the hub draws that width as its preset does.
    const r = await both.call("/template", both.owner, "PUT", { ...standard, pages: { order: { ...order, regions: { desk } } } });
    expect(r.status).toBe(200);
    expect((await json(r)).template.pages.order.regions).toEqual({ desk });
    expect((await site(CONTRACT_VERSION)).layout?.regions).toEqual({ desk });
  });
});
