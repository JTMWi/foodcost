import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createRow,
  deleteRow,
  listBatches,
  pruneChanges,
  undoBatch,
  withCompany,
  type ChangeContext,
  type CompanyScope,
  type Db,
} from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient, getRecipe, priceHistory, saveRecipe, updateIngredient, type LineInput } from "../src/index.ts";
import { matchLines } from "../src/recipes.ts";

const DAY = 86_400_000;
const NOW = 1_765_000_000_000;
let n = 0;
const ctx = (at = NOW): ChangeContext => ({ userId: "u1", source: "app", batchId: `h-${++n}`, now: at });

describe("matchLines", () => {
  const line = (id: string, position: number, ingredient: string, qty = 1) => ({
    id,
    position,
    ingredient_id: ingredient,
    group_id: null,
    sub_recipe_id: null,
    qty,
    unit: "g",
    yield_percent: null,
    note: null,
  });
  const ids = (r: ReturnType<typeof matchLines<ReturnType<typeof line>, ReturnType<typeof line>>>) => ({
    keep: r.keep.map((k) => `${k.was.id}>${k.now.id}`),
    add: r.add.map((l) => l.id),
    remove: r.remove.map((l) => l.id),
  });

  it("keeps every line when nothing moved", () => {
    const old = [line("a", 0, "flour"), line("b", 1, "salt")];
    expect(ids(matchLines(old, [line("x", 0, "flour"), line("y", 1, "salt", 5)]))).toEqual({ keep: ["a>x", "b>y"], add: [], remove: [] });
  });

  it("follows a line that moved, adds what is new and removes what is gone", () => {
    const old = [line("a", 0, "flour"), line("b", 1, "salt"), line("c", 2, "yeast")];
    const next = [line("x", 0, "salt"), line("y", 1, "water"), line("z", 2, "flour")];
    expect(ids(matchLines(old, next))).toEqual({ keep: ["b>x", "a>z"], add: ["y"], remove: ["c"] });
  });

  it("pairs two lines of the same ingredient by place first", () => {
    const old = [line("a", 0, "butter", 100), line("b", 1, "flour"), line("c", 2, "butter", 20)];
    // The first butter line is removed: the one left stays the one that was at its place.
    expect(ids(matchLines(old, [line("x", 0, "flour"), line("y", 2, "butter", 20)]))).toEqual({
      keep: ["b>x", "c>y"],
      add: [],
      remove: ["a"],
    });
  });
});

for (const target of TARGETS) {
  describe(`recipe history on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ings: string[] = [];
    const lines = (count = 40): LineInput[] => ings.slice(0, count).map((id, i) => ({ ingredientId: id, qty: 10 + i, unit: "g" }));
    // Asked inside the company's own transaction: SQLite has one connection.
    const changesIn = async (s: CompanyScope, batchId: string) =>
      Number(
        (
          await s
            .selectFrom("changes")
            .select((eb) => eb.fn.countAll().as("n"))
            .where("batch_id", "=", batchId)
            .executeTakeFirstOrThrow()
        ).n,
      );
    const shape = (r: Awaited<ReturnType<typeof getRecipe>>) =>
      r!.lines.map((l) => ({ id: l.id, ingredientId: l.ingredientId, qty: l.qty, unit: l.unit, note: l.note }));

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "h",
          name: "h",
          slug: "h",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await withCompany(db, "h", async (s) => {
        for (let i = 0; i < 42; i++)
          ings.push(await createIngredient(s, ctx(), { name: `Ingredient ${i}`, pack: { priceCents: 100 + i, qty: 1, unit: "kg" } }));
      });
    }, 60_000);
    afterAll(() => close());

    it("records only the line that changed when a long recipe is saved again", async () => {
      await withCompany(db, "h", async (s) => {
        const made = ctx();
        const id = await saveRecipe(s, made, { name: "Long", servings: 4, lines: lines() });
        expect(await changesIn(s, made.batchId)).toBe(41); // the recipe and its 40 lines
        const before = await getRecipe(s, id, { withCosts: false });

        const edit = ctx(NOW + 1000);
        const changed = lines();
        changed[7] = { ...changed[7]!, qty: 999 } as LineInput;
        await saveRecipe(s, edit, { name: "Long", servings: 4, lines: changed }, id);
        expect(await changesIn(s, edit.batchId)).toBe(2); // the recipe (its time of saving) and line 8
        const after = await getRecipe(s, id, { withCosts: false });
        expect(after!.lines[7]!.qty).toBe(999);
        // Every line kept its row.
        expect(after!.lines.map((l) => l.id)).toEqual(before!.lines.map((l) => l.id));

        await undoBatch(s, ctx(NOW + 2000), edit.batchId);
        expect(shape(await getRecipe(s, id, { withCosts: false }))).toEqual(shape(before));
      });
    });

    it("moves, removes and adds lines in one save, and undo puts every line back as it was", async () => {
      await withCompany(db, "h", async (s) => {
        const id = await saveRecipe(s, ctx(), { name: "Shuffle", servings: 2, lines: lines(5) });
        const before = await getRecipe(s, id, { withCosts: false });
        const edit = ctx(NOW + 1000);
        await saveRecipe(
          s,
          edit,
          {
            name: "Shuffle",
            servings: 2,
            lines: [
              { ingredientId: ings[4]!, qty: 14, unit: "g" }, // moved to the top, unchanged otherwise
              { ingredientId: ings[0]!, qty: 500, unit: "g", note: "sifted" }, // moved and changed
              { ingredientId: ings[2]!, qty: 12, unit: "g" }, // same place, same amount
              { ingredientId: ings[41]!, qty: 3, unit: "kg" }, // new
            ],
          },
          id,
        );
        const after = await getRecipe(s, id, { withCosts: false });
        expect(after!.lines.map((l) => [l.ingredientId, l.qty, l.unit, l.note])).toEqual([
          [ings[4], 14, "g", null],
          [ings[0], 500, "g", "sifted"],
          [ings[2], 12, "g", null],
          [ings[41], 3, "kg", null],
        ]);
        // recipe + 2 moved lines + 1 added + 2 removed; the line that stayed in place wrote nothing.
        expect(await changesIn(s, edit.batchId)).toBe(6);
        await undoBatch(s, ctx(NOW + 2000), edit.batchId);
        expect(shape(await getRecipe(s, id, { withCosts: false }))).toEqual(shape(before));
      });
    });

    it("still undoes a save recorded the old way (every line deleted and made again)", async () => {
      await withCompany(db, "h", async (s) => {
        const id = await saveRecipe(s, ctx(), { name: "Old style", servings: 2, lines: lines(3) });
        const before = await getRecipe(s, id, { withCosts: false });
        // What saveRecipe wrote before this change, for a recipe saved with one line.
        const old = ctx(NOW + 1000);
        for (const l of before!.lines) await deleteRow(s, old, "recipe_lines", l.id, "Recipe Old style");
        await createRow(
          s,
          old,
          "recipe_lines",
          {
            id: crypto.randomUUID(),
            recipe_id: id,
            position: 0,
            ingredient_id: ings[9]!,
            group_id: null,
            sub_recipe_id: null,
            qty: 1,
            unit: "kg",
            yield_percent: null,
            note: null,
          },
          "Recipe Old style",
        );
        expect((await getRecipe(s, id, { withCosts: false }))!.lines).toHaveLength(1);
        await undoBatch(s, ctx(NOW + 2000), old.batchId);
        expect(shape(await getRecipe(s, id, { withCosts: false }))).toEqual(shape(before));
      });
    });

    it("lists every save page by page, however many rows each one wrote", async () => {
      await withCompany(db, "h", async (s) => {
        const id = await saveRecipe(s, ctx(), { name: "Paged", servings: 1, lines: lines() });
        // 60 saves that each rewrite most of a 40-line recipe: far more than 500 history rows.
        for (let i = 0; i < 60; i++)
          await saveRecipe(
            s,
            ctx(NOW + i),
            { name: "Paged", servings: 1, lines: lines().map((l) => ({ ...l, qty: 100 + i }) as LineInput) },
            id,
          );
        const total = Number(
          (
            await s
              .selectFrom("changes")
              .select((eb) => eb.fn.countAll().as("n"))
              .executeTakeFirstOrThrow()
          ).n,
        );
        expect(total).toBeGreaterThan(2400);

        const all: Awaited<ReturnType<typeof listBatches>> = [];
        for (;;) {
          const page = await listBatches(s, { limit: 25, ...(all.length ? { before: all.at(-1)!.seq } : {}) });
          all.push(...page);
          if (page.length < 25) break;
        }
        const paged = all.filter((b) => b.labels[0] === "Recipe Paged");
        expect(paged).toHaveLength(61);
        expect(paged.at(-1)).toMatchObject({ op: "create", changes: 41 });
        expect(paged[0]).toMatchObject({ op: "update", changes: 41 });
        expect(new Set(all.map((b) => b.batchId)).size).toBe(all.length);
        expect(all.map((b) => b.seq)).toEqual([...all.map((b) => b.seq)].sort((a, b) => b - a));
        // The newest save can be undone, and the list then says so.
        await undoBatch(s, ctx(NOW + 100), paged[0]!.batchId);
        const top = await listBatches(s, { limit: 2 });
        expect(top[0]).toMatchObject({ isUndo: true });
        expect(top[1]).toMatchObject({ batchId: paged[0]!.batchId, undone: true });
      });
    }, 120_000);

    it("trims old history but keeps the price list's, so price history stays whole", async () => {
      await withCompany(db, "h", async (s) => {
        const old = NOW - 400 * DAY;
        const butter = await createIngredient(s, ctx(old), { name: "Old butter", pack: { priceCents: 400, qty: 1, unit: "kg" } });
        await updateIngredient(s, ctx(old + DAY), butter, { pack: { priceCents: 450, qty: 1, unit: "kg" } });
        const oldSave = ctx(old);
        await saveRecipe(s, oldSave, { name: "Ancient", servings: 1, lines: [{ ingredientId: butter, qty: 1, unit: "kg" }] });
        const recent = ctx(NOW - 10 * DAY);
        await saveRecipe(s, recent, { name: "Recent", servings: 1, lines: [{ ingredientId: butter, qty: 1, unit: "kg" }] });

        const removed = await pruneChanges(s, NOW - 365 * DAY);
        expect(removed).toBe(2); // the old recipe and its line
        const left = await listBatches(s, { limit: 200 });
        expect(left.some((b) => b.batchId === oldSave.batchId)).toBe(false);
        expect(left.some((b) => b.batchId === recent.batchId)).toBe(true);
        // The recipe itself is untouched; only the record of saving it went.
        expect(await s.selectFrom("recipes").select("id").where("name", "=", "Ancient").executeTakeFirst()).toBeDefined();
        const prices = await priceHistory(s, butter);
        expect(prices.points.map((p) => p.priceCents)).toEqual([400, 450]);
      });
    });
  });
}
