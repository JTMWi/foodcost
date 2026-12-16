import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath } from "../src/app-routes.ts";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/* Bank and cash over the routes (ADR 0035, phase 4). The books start on 1 January 2026, so the days used here are past. */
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

const upload = (cookie: string, text: string, headers: Record<string, string> = {}) =>
  i.app.request(`${BASE}/api/kitchen/books/bank/import?filename=jan.csv`, {
    method: "POST",
    headers: {
      cookie,
      origin: BASE,
      "content-type": "text/csv",
      "content-length": String(new TextEncoder().encode(text).length),
      ...headers,
    },
    body: text,
  });

describe("the bank and cash routes", () => {
  it("belong to accounting only", () => {
    for (const p of ["/books/bank/import", "/books/bank/lines", "/books/cash", "/books/cash/moves"])
      expect(appsOfPath(p), p).toEqual(["accounting"]);
  });

  it("reads a file, keeps its lines once, books a line on an account, and refuses people without the right", async () => {
    const file = "Date,Amount,Description\n2026-12-01,-3.10,Kosten rekening\n2026-12-02,12.00,Gift\n";
    const read = await upload(i.owner, file);
    expect(read.status, await read.clone().text()).toBe(201);
    expect(await json(read)).toMatchObject({ format: "csv", added: 2, alreadyHad: 0 });
    expect(await json(await upload(i.owner, file))).toMatchObject({ added: 0, alreadyHad: 2 });
    const bad = await upload(i.owner, "not a statement");
    expect(bad.status).toBe(400);
    expect((await json(bad)).error).toContain("not a bank statement");
    expect(
      (
        await i.app.request(`${BASE}/api/kitchen/books/bank/import`, {
          method: "POST",
          headers: { cookie: i.owner, origin: BASE },
          body: file,
        })
      ).status,
    ).toBe(411);

    const lines = (await json(await i.call("/books/bank/lines", i.owner))).lines as {
      id: string;
      message: string;
      suggestions: { code?: string }[];
    }[];
    const charge = lines.find((l) => l.message === "Kosten rekening")!;
    expect(charge.suggestions).toMatchObject([{ kind: "account", code: "656" }]);
    const booked = await i.call(`/books/bank/lines/${charge.id}/book`, i.owner, "POST", { kind: "account", code: "656" });
    expect(booked.status, await booked.clone().text()).toBe(200);
    expect(await json(booked)).toMatchObject({ status: "booked", bookedAs: "account 656" });
    const gift = lines.find((l) => l.message === "Gift")!;
    expect((await i.call(`/books/bank/lines/${gift.id}/ignore`, i.owner, "POST", { ignored: true })).status).toBe(200);
    expect(await json(await i.call("/books/bank/status", i.owner))).toMatchObject({
      open: 0,
      ignored: 1,
      booked: 1,
      bookBalanceCents: -310,
    });
    for (const who of [i.manager, i.cook, i.viewer]) {
      expect((await i.call("/books/bank/lines", who)).status).toBe(403);
      expect((await upload(who, file)).status).toBe(403);
      expect((await i.call(`/books/bank/lines/${gift.id}/ignore`, who, "POST", { ignored: false })).status).toBe(403);
    }
  });

  it("keeps the cash book: a move, a count with a difference, and the counts list", async () => {
    const move = await i.call("/books/cash/moves", i.owner, "POST", {
      date: "2026-12-03",
      amountCents: 20000,
      direction: "in",
      counter: "bank",
      description: "From the bank",
    });
    expect(move.status, await move.clone().text()).toBe(201);
    const book = await json(await i.call("/books/cash?from=2026-12-01&to=2026-12-31", i.owner));
    expect(book).toMatchObject({ openingCents: 0, closingCents: 20000 });
    const count = await i.call("/books/cash/counts", i.owner, "POST", { date: "2026-12-04", countedCents: 19900 });
    expect(await json(count)).toMatchObject({ expectedCents: 20000, differenceCents: -100 });
    expect((await json(await i.call("/books/cash/counts", i.owner))).counts).toHaveLength(1);
    expect((await i.call("/books/cash", i.cook)).status).toBe(403);
    expect((await i.call("/books/cash/counts", i.manager, "POST", { date: "2026-12-04", countedCents: 1 })).status).toBe(403);
  });
});
