import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/* Year end over the routes (ADR 0035, phase 7). */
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

describe("the year end routes", () => {
  it("belong to accounting only", () => {
    expect(appsOfPath("/books/years/x/end")).toEqual(["accounting"]);
    expect(appsOfPath("/books/years/x/close-and-carry")).toEqual(["accounting"]);
  });

  it("show the check, close with the password typed again, and refuse people without the right", async () => {
    const books = await json(await i.call("/books", i.owner));
    const id = books.years[0].id as string;
    const check = await i.call(`/books/years/${id}/end`, i.owner);
    expect(check.status, await check.clone().text()).toBe(200);
    expect(await json(check)).toMatchObject({ canClose: true, resultCents: 0, hasNext: false });
    for (const who of [i.manager, i.cook, i.viewer]) {
      expect((await i.call(`/books/years/${id}/end`, who)).status).toBe(403);
      expect((await i.call(`/books/years/${id}/close-and-carry`, who, "POST")).status).toBe(403);
    }
    expect((await i.call(`/books/years/${id}/close-and-carry`, i.owner, "POST")).status).toBe(403);
    expect((await i.call("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
    const done = await i.call(`/books/years/${id}/close-and-carry`, i.owner, "POST");
    expect(done.status, await done.clone().text()).toBe(200);
    expect(await json(done)).toMatchObject({ entryId: null });
    expect((await json(await i.call("/books", i.owner))).years).toHaveLength(2);
  });
});
