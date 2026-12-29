import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

/* Cookbooks : shelves for recipes, made by whoever writes recipes, undone through the history. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let owner = "";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "s".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
}, 30_000);
afterAll(async () => {
  await db.close();
});

describe("cookbooks", () => {
  it("are made, renamed, ordered and taken away, and a recipe may be on several", async () => {
    const made = async (name: string) => ((await (await call("/kitchen/cookbooks", owner, "POST", { name })).json()) as Json).id as string;
    const beef = await made("Beef");
    const soups = await made("Soups");
    const stews = await made("Stews");
    const dup = await call("/kitchen/cookbooks", owner, "POST", { name: " beef " });
    expect(dup.status).toBe(400);
    expect(((await dup.json()) as Json).field).toBe("name");
    const recipe = (await (await call("/kitchen/recipes", owner, "POST", { name: "Beef stew", servings: 4, lines: [] })).json()) as Json;
    expect((await call(`/kitchen/recipes/${recipe.id}/cookbooks`, owner, "PUT", { cookbookIds: [beef, stews] })).status).toBe(200);
    const list = async () =>
      ((await (await call("/kitchen/cookbooks", owner)).json()) as Json[]).map((b) => `${b.name}:${b.recipeIds.length}`);
    expect(await list()).toEqual(["Beef:1", "Soups:0", "Stews:1"]);
    // A recipe is moved by sending its new list: Beef goes, Soups comes.
    await call(`/kitchen/recipes/${recipe.id}/cookbooks`, owner, "PUT", { cookbookIds: [soups, stews] });
    expect(await list()).toEqual(["Beef:0", "Soups:1", "Stews:1"]);
    // An unknown cookbook is refused with the field.
    const bad = await call(`/kitchen/recipes/${recipe.id}/cookbooks`, owner, "PUT", { cookbookIds: ["nope"] });
    expect(bad.status).toBe(400);
    await call("/kitchen/cookbooks/order", owner, "PUT", { ids: [stews, beef, soups] });
    expect(await list()).toEqual(["Stews:1", "Beef:0", "Soups:1"]);
    expect((await call(`/kitchen/cookbooks/${beef}`, owner, "PUT", { name: "Veal" })).status).toBe(200);
    expect(await list()).toEqual(["Stews:1", "Veal:0", "Soups:1"]);
    // Taking one away leaves the recipe, and Undo brings the cookbook and its link back.
    const gone = (await (await call(`/kitchen/cookbooks/${stews}`, owner, "DELETE")).json()) as Json;
    expect(await list()).toEqual(["Veal:0", "Soups:1"]);
    expect((await call(`/kitchen/recipes/${recipe.id}`, owner)).status).toBe(200);
    expect((await call(`/kitchen/history/${gone.batchId}/undo`, owner, "POST")).status).toBe(200);
    expect(await list()).toEqual(["Stews:1", "Veal:0", "Soups:1"]);
    expect((await call(`/kitchen/cookbooks/${stews}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/kitchen/cookbooks/${stews}`, owner, "DELETE")).status).toBe(404);
  });

  it("takes several recipes at once, leaves what is there, and Undo takes only the new ones back", async () => {
    const book = ((await (await call("/kitchen/cookbooks", owner, "POST", { name: "Pork" })).json()) as Json).id as string;
    const make = async (name: string) =>
      ((await (await call("/kitchen/recipes", owner, "POST", { name, servings: 2, lines: [] })).json()) as Json).id as string;
    const [a, b, c] = [await make("Pork belly"), await make("Pork chop"), await make("Pulled pork")];
    await call(`/kitchen/recipes/${a}/cookbooks`, owner, "PUT", { cookbookIds: [book] });
    const done = (await (await call(`/kitchen/cookbooks/${book}/recipes`, owner, "POST", { recipeIds: [a, b, c, b] })).json()) as Json;
    expect(done.added).toBe(2);
    const pork = async () =>
      (((await (await call("/kitchen/cookbooks", owner)).json()) as Json[]).find((x) => x.id === book)!.recipeIds as string[]).sort();
    expect(await pork()).toEqual([a, b, c].sort());
    // Asking again changes nothing.
    expect(((await (await call(`/kitchen/cookbooks/${book}/recipes`, owner, "POST", { recipeIds: [a, b, c] })).json()) as Json).added).toBe(
      0,
    );
    expect((await call(`/kitchen/history/${done.batchId}/undo`, owner, "POST")).status).toBe(200);
    expect(await pork()).toEqual([a]);
    // An unknown recipe or cookbook is refused.
    expect((await call(`/kitchen/cookbooks/${book}/recipes`, owner, "POST", { recipeIds: ["nope"] })).status).toBe(400);
    expect((await call(`/kitchen/cookbooks/nope/recipes`, owner, "POST", { recipeIds: [a] })).status).toBe(404);
  });

  it("filters the recipe cost report by a cookbook or by none", async () => {
    const names = async (q: string) =>
      (((await (await call(`/kitchen/reports/costs?of=recipes${q}`, owner)).json()) as Json).rows as Json[]).map((r) => r.name);
    const books = (await (await call("/kitchen/cookbooks", owner)).json()) as Json[];
    const pork = books.find((x) => x.name === "Pork")!.id as string;
    expect(await names(`&cookbook=${pork}`)).toEqual(["Pork belly"]);
    expect(await names("&cookbook=none")).not.toContain("Pork belly");
    expect(await names("")).toContain("Pork belly");
    expect(await names("")).toContain("Pork chop");
  });

  it("puts every imported recipe on the ticked cookbooks in the import's own batch", async () => {
    const book = ((await (await call("/kitchen/cookbooks", owner, "POST", { name: "Imported" })).json()) as Json).id as string;
    const draft = {
      source: { type: "url", ref: "https://x.test/p", url: "https://x.test/p" },
      name: "Imported tart",
      servings: 4,
      lines: [{ text: "100 g sugar", qty: 100, unit: "g", use: null, newName: "Sugar", from: "sugar" }],
      steps: ["Bake."],
    };
    const bad = await call("/kitchen/import/commit", owner, "POST", { drafts: [draft], cookbookIds: ["nope"] });
    expect(bad.status).toBe(400);
    const ok = await call("/kitchen/import/commit", owner, "POST", { drafts: [draft], cookbookIds: [book] });
    expect(ok.status).toBe(201);
    const out = (await ok.json()) as Json;
    const on = async () => ((await (await call("/kitchen/cookbooks", owner)).json()) as Json[]).find((x) => x.id === book)!.recipeIds;
    expect(await on()).toEqual([out.recipes[0].id]);
    expect((await call(`/kitchen/history/${out.batchId}/undo`, owner, "POST")).status).toBe(200);
    expect(await on()).toEqual([]);
  });
});
