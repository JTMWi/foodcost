import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/* The wage journal over the route (ADR 0035, phase 6). */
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

const FILE = "Account;Debit;Credit;Date\n620000;100,00;;2026-03-31\n455000;;100,00;2026-03-31\n";
const upload = (cookie: string, text: string, query = "") =>
  i.app.request(`${BASE}/api/kitchen/books/wages/import${query}`, {
    method: "POST",
    headers: { cookie, origin: BASE, "content-type": "text/csv", "content-length": String(new TextEncoder().encode(text).length) },
    body: text,
  });

describe("the wage journal route", () => {
  it("belongs to accounting only", () => {
    expect(appsOfPath("/books/wages/import")).toEqual(["accounting"]);
  });

  it("makes a draft entry once, and refuses people without the right and a file without a length", async () => {
    const r = await upload(i.owner, FILE);
    expect(r.status, await r.clone().text()).toBe(201);
    expect(await json(r)).toMatchObject({ date: "2026-03-31", lines: [{ code: "455" }, { code: "620" }] });
    const again = await upload(i.owner, FILE);
    expect(again.status).toBe(400);
    expect((await json(again)).error).toContain("read before");
    for (const who of [i.manager, i.cook, i.viewer]) expect((await upload(who, FILE)).status).toBe(403);
    const noLength = await i.app.request(`${BASE}/api/kitchen/books/wages/import`, {
      method: "POST",
      headers: { cookie: i.owner, origin: BASE },
      body: FILE,
    });
    expect(noLength.status).toBe(411);
  });
});
