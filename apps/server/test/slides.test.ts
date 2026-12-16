import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appOfPath } from "../src/app-routes.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/*
 * Menu pictures on a paired screen (ADR 0029, phase 5), over the routes on a shift-planning-only install: who may upload, what is checked,
 * what a screen is given, and that a screen of another mode gets nothing.
 */
let alone: Install;
let siteId = "";
let screenId = "";
let cookie = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const screenCall = (path: string, ck: string, method = "GET", body?: unknown) =>
  alone.app.request(`${BASE}/api/screen${path}`, {
    method,
    headers: { cookie: ck, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const png = (n = 1) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, n, ...new Array(40).fill(n)]);
/** An upload: the raw file as the body, with its size. */
const upload = (who: string, bytes: Uint8Array, id = screenId, sendLength = true) =>
  alone.app.request(`${BASE}/api/kitchen/screens/${id}/slides`, {
    method: "POST",
    headers: {
      cookie: who,
      origin: BASE,
      "content-type": "application/octet-stream",
      ...(sendLength ? { "content-length": String(bytes.length) } : {}),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
async function pair(mode: string, name: string) {
  const p = await json<{ code: string; secret: string }>(await screenCall("/pair", "", "POST"));
  const made = await alone.call("/screens", alone.owner, "POST", { code: p.code, siteId, name, mode, config: {} });
  expect(made.status).toBe(201);
  const res = await screenCall("/pair/poll", "", "POST", { secret: p.secret });
  return { id: (await json<{ id: string }>(made)).id, cookie: cookies(res.headers) };
}

beforeAll(async () => {
  alone = await install("shifts");
  siteId = (await json<{ id: string }[]>(await alone.call("/sites", alone.owner)))[0]!.id;
  const pictures = await pair("pictures", "Window");
  screenId = pictures.id;
  cookie = pictures.cookie;
}, 60_000);
afterAll(async () => alone.db.close());

describe("pictures on a screen", () => {
  it("belong to the screens, outside the API", () => {
    expect(appOfPath(`/screens/${screenId}/slides`)).toBe("screens"); // shared: open for either app
    expect(APP_ONLY.test(`/screens/${screenId}/slides`)).toBe(true);
  });

  it("are uploaded by a manager and not by a cook, and need the size up front", async () => {
    const { manager, cook } = alone;
    expect((await upload(cook, png())).status).toBe(403);
    expect((await upload(manager, png(), screenId, false)).status).toBe(411);
    const made = await upload(manager, png(1));
    expect(made.status).toBe(201);
    expect((await json(made)).slides).toMatchObject([{ seconds: 10, fit: "whole", sort: 0 }]);
    expect((await alone.call(`/screens/${screenId}/slides`, cook)).status).toBe(403);
    expect((await json(await alone.call(`/screens/${screenId}/slides`, manager))).slides).toHaveLength(1);
  });

  it("refuse a file that isn't a picture or PDF, a file too big, and a screen that isn't set to pictures", async () => {
    const { manager } = alone;
    const html = new TextEncoder().encode("<html><body>not a picture at all, whatever the name says</body></html>");
    const r = await upload(manager, html);
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ error: expect.stringContaining("isn't a PNG, JPG or PDF"), field: "file" });
    const big = new Uint8Array(21 * 1024 * 1024);
    big.set(png());
    expect((await upload(manager, big)).status).toBe(413);
    const menu = await pair("menu", "Menu TV");
    const wrong = await upload(manager, png(), menu.id);
    expect(wrong.status).toBe(400);
    expect((await json(wrong)).error).toContain("set to show pictures");
    expect((await upload(manager, new Uint8Array(0), screenId)).status).toBe(400);
  });

  it("make a PDF into a picture a page, and tell a locked one plainly", async () => {
    const { manager } = alone;
    const fixtures = join(import.meta.dirname, "..", "..", "..", "packages", "importer", "test", "fixtures");
    const before = (await json(await alone.call(`/screens/${screenId}/slides`, manager))).slides.length;
    const ok = await upload(manager, new Uint8Array(readFileSync(join(fixtures, "invoice-text.pdf"))));
    expect(ok.status).toBe(201);
    const added = (await json(ok)).slides as { id: string }[];
    expect(added.length).toBeGreaterThanOrEqual(1);
    const pic = await alone.call(`/screens/${screenId}/slides/${added[0]!.id}/picture`, manager);
    expect(pic.headers.get("content-type")).toBe("image/jpeg");
    expect(pic.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await json(await alone.call(`/screens/${screenId}/slides`, manager))).slides).toHaveLength(before + added.length);
    const locked = await upload(manager, new Uint8Array(readFileSync(join(fixtures, "invoice-locked.pdf"))));
    expect(locked.status).toBe(400);
    expect((await json(locked)).error).toBe("This PDF is locked with a password. Save a copy without the password and try again.");
  }, 60_000);

  it("give the screen today's pictures and the pictures themselves, and only to a screen set to pictures", async () => {
    const list = await json<{ slides: { id: string; seconds: number; fit: string }[] }>(await screenCall("/slides", cookie));
    expect(list.slides.length).toBeGreaterThan(0);
    expect(Object.keys(list.slides[0]!).sort()).toEqual(["fit", "id", "seconds"]);
    const first = list.slides[0]!;
    const pic = await screenCall(`/slides/${first.id}/picture`, cookie);
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await pic.arrayBuffer())[0]).toBe(0x89);
    // Another mode, no cookie, and a picture id of another screen get nothing.
    const other = await pair("menu", "Other TV");
    expect((await screenCall("/slides", other.cookie)).status).toBe(403);
    expect((await screenCall(`/slides/${first.id}/picture`, other.cookie)).status).toBe(403);
    expect((await screenCall("/slides", "")).status).toBe(401);
    const second = await pair("pictures", "Back wall");
    expect((await screenCall(`/slides/${first.id}/picture`, second.cookie)).status).toBe(404);
  });

  it("change how long and when, in order, and drop the ones whose days are over", async () => {
    const { manager } = alone;
    const slides = (await json(await alone.call(`/screens/${screenId}/slides`, manager))).slides as { id: string }[];
    const first = slides[0]!.id;
    const changed = await alone.call(`/screens/${screenId}/slides/${first}`, manager, "PATCH", {
      seconds: 30,
      fit: "fill",
      from: "2020-01-01",
      until: "2020-01-31",
    });
    expect(changed.status).toBe(200);
    expect((await json(changed)).slide).toMatchObject({ seconds: 30, fit: "fill", from: "2020-01-01", until: "2020-01-31" });
    // Its days are over: the screen no longer gets it, the back office still lists it.
    const today = (await json<{ slides: { id: string }[] }>(await screenCall("/slides", cookie))).slides.map((s) => s.id);
    expect(today).not.toContain(first);
    expect((await json(await alone.call(`/screens/${screenId}/slides`, manager))).slides.map((s: { id: string }) => s.id)).toContain(first);
    const bad = await alone.call(`/screens/${screenId}/slides/${first}`, manager, "PATCH", { seconds: 3 });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({ field: "seconds" });
    const moved = await alone.call(`/screens/${screenId}/slides/${first}/move`, manager, "POST", { direction: "down" });
    expect((await json(moved)).slides[1].id).toBe(first);
    expect((await alone.call(`/screens/${screenId}/slides/${first}/move`, manager, "POST", { direction: "sideways" })).status).toBe(400);
  });

  it("are removed with their picture, and go with their screen", async () => {
    const { manager, cook } = alone;
    const slides = (await json(await alone.call(`/screens/${screenId}/slides`, manager))).slides as { id: string; imageId: string }[];
    expect((await alone.call(`/screens/${screenId}/slides/${slides[0]!.id}`, cook, "DELETE")).status).toBe(403);
    expect((await alone.call(`/screens/${screenId}/slides/${slides[0]!.id}`, manager, "DELETE")).status).toBe(200);
    expect((await alone.call(`/screens/${screenId}/slides/${slides[0]!.id}`, manager, "DELETE")).status).toBe(404);
    expect(await alone.db.kysely.selectFrom("images").select("id").where("id", "=", slides[0]!.imageId).execute()).toEqual([]);
  });
});
