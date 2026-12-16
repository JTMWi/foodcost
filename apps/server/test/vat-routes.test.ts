import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* The VAT return over the routes (ADR 0035, phase 5). The books start on 1 January 2026, so the months used here are past. */
let i: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  i = await install();
  await i.call("/apps", i.owner, "PUT", { accounting: true });
  await i.call("/books/setup", i.owner, "POST", { start: "2026-01-01" });
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const declarant = {
  vatNumber: "BE 0123.456.789",
  name: "Test BV",
  street: "Rue 1",
  postCode: "1000",
  city: "Brussels",
  email: "a@b.be",
  phone: "02 123 45 67",
};

describe("the VAT routes", () => {
  it("belong to accounting only", () => {
    for (const p of ["/books/vat", "/books/vat/file", "/books/vat/filed", "/books/vat/returns"])
      expect(appsOfPath(p), p).toEqual(["accounting"]);
  });

  it("works a return out, gives the Intervat file, files it once, and refuses people without the right", async () => {
    const r = await i.call("/books/vat?year=2026&month=3", i.owner);
    expect(r.status, await r.clone().text()).toBe(200);
    expect(await json(r)).toMatchObject({ grids: { "71": 0, "72": 0 }, filed: null });
    expect((await i.call("/books/vat?year=2026&month=13", i.owner)).status).toBe(400);

    const file = await i.call("/books/vat/file", i.owner, "POST", { year: 2026, month: 3, ...declarant });
    expect(file.status, await file.clone().text()).toBe(200);
    expect(file.headers.get("content-type")).toContain("ISO-8859-1");
    expect(await file.text()).toContain("VATConsignment");
    expect((await i.call("/books/vat/file", i.owner, "POST", { year: 2026, month: 3 })).status).toBe(400);

    const filed = await i.call("/books/vat/filed", i.owner, "POST", { year: 2026, month: 3, filedOn: "2026-04-10" });
    expect(filed.status, await filed.clone().text()).toBe(201);
    expect((await i.call("/books/vat/filed", i.owner, "POST", { year: 2026, month: 3, filedOn: "2026-04-10" })).status).toBe(400);
    expect((await json(await i.call("/books/vat/returns", i.owner))).returns).toHaveLength(1);

    for (const who of [i.manager, i.cook, i.viewer]) {
      expect((await i.call("/books/vat?year=2026&month=3", who)).status).toBe(403);
      expect((await i.call("/books/vat/file", who, "POST", { year: 2026, month: 3, ...declarant })).status).toBe(403);
      expect((await i.call("/books/vat/filed", who, "POST", { year: 2026, month: 4, filedOn: "2026-05-10" })).status).toBe(403);
    }
  });
});
