import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, getRecipe, listIngredients, saveImage } from "@foodcost/kitchen";
import {
  commitImport,
  extractRecipe,
  getImportSettings,
  importContext,
  mealieAbout,
  mealieConfig,
  mealieList,
  mealiePicture,
  mealieRecipe,
  pagePictures,
  pageRecipe,
  setMealieSettings,
  toDraft,
} from "../src/index.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "import", batchId: `imp-${++n}`, now: 1_765_000_000_000 });
const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
const TOKEN = "tok-123";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...new Array(30).fill(3)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(10, 1)]);
// A stand-in Mealie and recipe site on 127.0.0.1.
let server: Server;
let base = "";
const PAGE = `<html><head><title>x</title><script type="application/ld+json">${JSON.stringify({
  "@type": "Recipe",
  name: "Pancakes",
  recipeYield: "4 servings",
  recipeIngredient: ["200 g all-purpose flour", "2 large eggs", "Salt to taste", "1 tsp vanilla"],
  recipeInstructions: ["Mix.", "Fry."],
  nutrition: { calories: "300 kcal" },
})}</script></head></html>`;
beforeAll(async () => {
  server = createServer((req, res) => {
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (req.url === "/pancakes") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGE);
      return;
    }
    if (req.url === "/a.jpg" || req.url === "/same.jpg") {
      res.writeHead(200, { "content-type": "image/jpeg" });
      res.end(JPEG);
      return;
    }
    if (req.url === "/fake.jpg") {
      res.writeHead(200, { "content-type": "image/jpeg" });
      res.end("<html>not a picture</html>");
      return;
    }
    if (req.url === "/api/media/recipes/m1/images/original.webp" && req.headers.authorization === `Bearer ${TOKEN}`) {
      res.writeHead(200, { "content-type": "image/webp" });
      res.end(WEBP);
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/pancakes" });
      res.end();
      return;
    }
    if (!req.url?.startsWith("/api/")) return json(404, {});
    if (req.url === "/api/app/about") return json(200, { version: "v2.8.0" });
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return json(401, {});
    if (req.url === "/api/users/self") return json(200, { username: "john" });
    if (req.url.startsWith("/api/recipes?"))
      return json(200, { items: [{ id: "m1", slug: "tomato-soup", name: "Tomato soup", tags: [{ name: "Soup" }] }], total_pages: 1 });
    if (req.url === "/api/recipes/tomato-soup") {
      return json(200, {
        id: "m1",
        slug: "tomato-soup",
        name: "Tomato soup",
        recipeServings: 2,
        recipeIngredient: [
          { quantity: 800, unit: { name: "gram" }, food: { name: "Tomatoes" }, display: "800 gram Tomatoes" },
          { quantity: 1, unit: { name: "tablespoon" }, food: { name: "olive oil" }, display: "1 tablespoon olive oil" },
        ],
        recipeInstructions: [{ text: "Cook." }],
      });
    }
    json(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("reading other servers", () => {
  it("refuses private addresses for pages, but lets the configured Mealie through", async () => {
    await expect(pageRecipe(`${base}/pancakes`)).rejects.toThrow(/private network/);
    await expect(mealieAbout({ url: base, token: TOKEN })).resolves.toEqual({ version: "v2.8.0", user: "john" });
    await expect(mealieAbout({ url: base, token: "wrong" })).rejects.toThrow(/refused the API token/);
    expect(await mealieList({ url: base, token: TOKEN })).toEqual([{ id: "m1", slug: "tomato-soup", name: "Tomato soup", tags: ["Soup"] }]);
  });

  it("reads a page through a redirect when private addresses are allowed (tests)", async () => {
    process.env.FOODCOST_IMPORT_ALLOW_PRIVATE = "true";
    try {
      const { source, ref } = await pageRecipe(`${base}/redirect`);
      expect([source.name, source.servings, source.ingredients.length, ref.type]).toEqual(["Pancakes", 4, 4, "url"]);
    } finally {
      delete process.env.FOODCOST_IMPORT_ALLOW_PRIVATE;
    }
  });

  it("fetches a page's pictures once each, skipping what isn't a picture, and Mealie's with the token", async () => {
    expect(await pagePictures([`${base}/a.jpg`], `${base}/pancakes`)).toEqual([]); // private address, refused
    process.env.FOODCOST_IMPORT_ALLOW_PRIVATE = "true";
    try {
      const pics = await pagePictures([`${base}/fake.jpg`, `${base}/a.jpg`, `${base}/same.jpg`, `${base}/missing.jpg`], `${base}/pancakes`);
      expect(pics.map((p) => [p.mime, p.from])).toEqual([["image/jpeg", "127.0.0.1"]]);
    } finally {
      delete process.env.FOODCOST_IMPORT_ALLOW_PRIVATE;
    }
    expect((await mealiePicture({ url: base, token: TOKEN }, "m1")).map((p) => [p.mime, p.from])).toEqual([["image/webp", "Mealie"]]);
    expect(await mealiePicture({ url: base, token: "wrong" }, "m1")).toEqual([]);
  });
});

for (const target of TARGETS) {
  describe(`importing on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await withCompany(db, "a", async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour" });
        ids.eggs = await createIngredient(s, ctx(), { name: "Eggs" });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("keeps the Mealie token sealed and never returns it", async () => {
      const s = await withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: `${base}/`, token: TOKEN }));
      expect(s).toEqual({ mealie: { url: base, tokenSet: true, configured: true }, learned: 0 });
      const raw = await withCompany(db, "a", (sc) =>
        sc.selectFrom("company_settings").select("value").where("key", "=", "import.mealie").executeTakeFirstOrThrow(),
      );
      expect(raw.value).not.toContain(TOKEN);
      expect(await withCompany(db, "a", (sc) => mealieConfig(sc, sealer))).toEqual({ url: base, token: TOKEN });
      await expect(withCompany(db, "a", (sc) => setMealieSettings(sc, null, { token: "x" }))).rejects.toMatchObject({ field: "token" });
      await expect(withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: "ftp://x" }))).rejects.toMatchObject({ field: "url" });
    });

    it("keeps the saved token from following a changed address", async () => {
      // Resaving the same address without a token is fine; another address without a new token is refused.
      await withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: base }));
      await expect(withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: "http://evil.example.org" }))).rejects.toMatchObject({
        field: "token",
        message: "Enter the password or key for the new address.",
      });
      await expect(
        withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: "http://evil.example.org", token: "" })),
      ).rejects.toMatchObject({ field: "token" });
      expect(await withCompany(db, "a", (sc) => mealieConfig(sc, sealer))).toEqual({ url: base, token: TOKEN });
      // With a new token it is saved, and the old one is gone; put the stand-in back for the tests after this one.
      await withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: "http://other.example.net", token: "new-token" }));
      expect(await withCompany(db, "a", (sc) => mealieConfig(sc, sealer))).toEqual({ url: "http://other.example.net", token: "new-token" });
      await withCompany(db, "a", (sc) => setMealieSettings(sc, sealer, { url: base, token: TOKEN }));
    });

    it("drafts, commits in one undoable batch and learns matches", async () => {
      const page = {
        name: "Pancakes",
        servings: 4,
        ingredients: ["200 g all-purpose flour", "2 large eggs", "Salt to taste", "1 tsp vanilla"],
        steps: ["Mix.", "Fry."],
        images: [],
        nutrition: { energyKcal: 300 },
        url: "",
        description: "",
      };
      const c1 = await withCompany(db, "a", (s) => importContext(s));
      const draft = toDraft(page, { type: "url", ref: "https://x.test/p", url: "https://x.test/p" }, c1.names, c1.learned, null);
      expect(draft.lines.map((l) => [l.qty, l.unit, l.use?.name ?? `new ${l.newName}`])).toEqual([
        [200, "g", "Flour"],
        [2, "each", "Eggs"],
        [0, "g", "new Salt"],
        [1, "tsp", "new Vanilla"],
      ]);

      const batch = ctx();
      const lines = draft.lines.map((l) => ({ ...l, use: l.use && { id: l.use.id, kind: l.use.kind } }));
      lines[3]!.use = { id: ids.flour!, kind: "ingredient" }; // a person says "vanilla" means flour, to test learning
      const out = await withCompany(db, "a", (s) => commitImport(s, batch, [{ ...draft, servings: 4, lines }]));
      expect(out.newIngredients).toEqual([]); // "Salt to taste" has no amount, so it becomes a note, not an ingredient
      const r = await withCompany(db, "a", (s) => getRecipe(s, out.recipes[0]!.id, { withCosts: false }));
      expect(r!.lines.map((l) => [l.name, l.qty, l.unit])).toEqual([
        ["Flour", 200, "g"],
        ["Eggs", 2, "each"],
        ["Flour", 1, "tsp"],
      ]);
      expect(r!.steps.at(-1)!.text).toBe("Without a quantity in the original: Salt to taste");

      const c2 = await withCompany(db, "a", (s) => importContext(s));
      expect(c2.imported.get("https://x.test/p")).toBe("Pancakes");
      expect(toDraft(page, draft.source, c2.names, c2.learned, null).lines[3]).toMatchObject({ match: "learned", use: { id: ids.flour } });
      expect((await withCompany(db, "a", (s) => getImportSettings(s))).learned).toBe(3); // all-purpose flour, large eggs, vanilla

      await withCompany(db, "a", (s) => undoBatch(s, ctx(), batch.batchId));
      expect((await withCompany(db, "a", (s) => listIngredients(s, { withPrices: false }))).map((i) => i.name)).toEqual(["Eggs", "Flour"]);
    });

    it("guesses waiting from the steps and the page's times, and saves only the minutes the person sends back", async () => {
      const html = `<script type="application/ld+json">${JSON.stringify({
        "@type": "Recipe",
        name: "Focaccia",
        prepTime: "PT20M",
        cookTime: "PT25M",
        totalTime: "PT3H",
        recipeIngredient: ["500 g flour"],
        recipeInstructions: ["Mix the dough.", "Cover and let rest for 90 minutes.", "Bake for 25 minutes."],
      })}</script>`;
      const src = extractRecipe(html, "https://x.test/f")!;
      expect(src.times).toEqual({ prepMin: 20, cookMin: 25, totalMin: 180, waitingMin: 135 });
      const c = await withCompany(db, "a", (sc) => importContext(sc));
      const draft = toDraft(src, { type: "url", ref: "https://x.test/f", url: "https://x.test/f" }, c.names, c.learned, null);
      expect(draft.times?.waitingMin).toBe(135);
      expect(draft.stepWaits).toEqual([
        null,
        { restMin: 90, phrase: "let rest for 90 minutes" },
        { restMin: 25, phrase: "Bake for 25 minutes" },
      ]);
      // The person keeps the guess for step 2, types hands-on minutes for step 1, and changes nothing else; a bad number is dropped.
      const stepTimes = [{ handsOnMin: 15 }, { restMin: 90 }, { restMin: 2.5, handsOnMin: -3 }];
      const lines = draft.lines.map((l) => ({ ...l, use: l.use && { id: l.use.id, kind: l.use.kind } }));
      const out = await withCompany(db, "a", (sc) => commitImport(sc, ctx(), [{ ...draft, servings: 4, lines, stepTimes }]));
      const r = await withCompany(db, "a", (sc) => getRecipe(sc, out.recipes[0]!.id, { withCosts: false }));
      expect(r!.steps.map((st) => [st.handsOnMin, st.restMin])).toEqual([
        [15, undefined],
        [undefined, 90],
        [undefined, undefined],
      ]);
    });

    it("imports from Mealie end to end", async () => {
      const cfg = (await withCompany(db, "a", (s) => mealieConfig(s, sealer)))!;
      const { source, ref } = await mealieRecipe(cfg, "tomato-soup");
      const c = await withCompany(db, "a", (s) => importContext(s));
      const d = toDraft(source, ref, c.names, c.learned, null);
      expect(d.lines.map((l) => [l.qty, l.unit, l.newName])).toEqual([
        [800, "g", "Tomatoes"],
        [1, "tbsp", "Olive oil"],
      ]);
      const [pic] = await mealiePicture(cfg, ref.ref);
      const imageId = await withCompany(db, "a", (s) => saveImage(s, pic!.bytes, { userId: "u1" }));
      const out = await withCompany(db, "a", (s) => commitImport(s, ctx(), [{ ...d, servings: 2, imageId }]));
      expect(out.newIngredients).toEqual(["Tomatoes", "Olive oil"]);
      expect((await withCompany(db, "a", (s) => getRecipe(s, out.recipes[0]!.id, { withCosts: false })))!.photos).toEqual([imageId]);
      await expect(withCompany(db, "a", (s) => commitImport(s, ctx(), [{ ...d, servings: 0 }]))).rejects.toMatchObject({
        field: "drafts.0.servings",
      });
    });
  });
}
