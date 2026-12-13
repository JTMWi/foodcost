import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  activeSlides,
  addSlides,
  listSlides,
  moveSlide,
  prepareUpload,
  removeSlide,
  slideBytes,
  slidePicture,
  SLIDES_MAX_PER_SCREEN,
  updateSlide,
  type Prepared,
} from "../src/index.ts";

/* Menu pictures on a paired screen (ADR 0029, phase 5), on every database the tests run on. */
const png = (n = 0): Prepared => ({
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, n, ...new Array(40).fill(n)]),
  mime: "image/png",
});

describe("what an upload is checked for", () => {
  it("keeps a picture as it is and refuses anything that is not a picture or PDF, whatever it is called", async () => {
    const bytes = png().bytes;
    expect(await prepareUpload(bytes)).toEqual([{ bytes, mime: "image/png" }]);
    const html = new TextEncoder().encode("<html><body>hello, I am not a picture</body></html>");
    await expect(prepareUpload(html)).rejects.toThrow(/isn't a PNG, JPG or PDF/);
    await expect(prepareUpload(new Uint8Array(0))).rejects.toThrow(/isn't a PNG, JPG or PDF/);
  });
  it("refuses a picture over 5 MB and a PDF over 20 MB before reading them", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(png().bytes);
    await expect(prepareUpload(big)).rejects.toThrow(/too large.*5 MB/);
    const pdf = new Uint8Array(20 * 1024 * 1024 + 1);
    pdf.set(new TextEncoder().encode("%PDF-1.4\n"));
    await expect(prepareUpload(pdf)).rejects.toThrow(/too large.*20 MB/);
  });
  it("turns a PDF into one picture a page, and says plainly when it can't", async () => {
    const locked = new Uint8Array(
      readFileSync(join(import.meta.dirname, "..", "..", "importer", "test", "fixtures", "invoice-locked.pdf")),
    );
    await expect(prepareUpload(locked)).rejects.toThrow(
      "This PDF is locked with a password. Save a copy without the password and try again.",
    );
    const text = new Uint8Array(readFileSync(join(import.meta.dirname, "..", "..", "importer", "test", "fixtures", "invoice-text.pdf")));
    const pages = await prepareUpload(text);
    expect(pages.length).toBeGreaterThanOrEqual(1);
    expect(pages.every((p) => p.mime === "image/jpeg" && p.bytes.length > 1000)).toBe(true);
  });
});

describe("only two files read PDFs", () => {
  it("keeps unpdf behind pdf-pages.ts here and pdf-read.ts in the importer (ADR 0014)", () => {
    const usersOf = (dir: string) =>
      readdirSync(dir)
        .filter((f) => f.endsWith(".ts") && statSync(join(dir, f)).isFile() && readFileSync(join(dir, f), "utf8").includes('from "unpdf'))
        .sort();
    expect(usersOf(join(import.meta.dirname, "..", "src"))).toEqual(["pdf-pages.ts"]);
    expect(usersOf(join(import.meta.dirname, "..", "..", "importer", "src"))).toEqual(["pdf-read.ts"]);
  });
});

for (const target of TARGETS) {
  describe(`slides on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof target.open>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"]) {
        await admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
        await admin.kysely
          .insertInto("sites")
          .values({
            id: `main-${id}`,
            company_id: id,
            name: "main",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            clock_rules: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
        for (const [dev, mode] of [
          ["pics", "pictures"],
          ["menu", "menu"],
          ["gone", "pictures"],
        ] as const)
          await admin.kysely
            .insertInto("devices")
            .values({
              id: `${dev}-${id}`,
              company_id: id,
              site_id: `main-${id}`,
              kind: "other",
              name: dev,
              created_at: 1,
              last_seen_at: null,
              revoked_at: dev === "gone" ? 5 : null,
              mode,
              config: "{}",
              queue_count: null,
              queue_oldest: null,
            })
            .execute();
      }
    }, 60_000);
    afterAll(async () => close());

    it("adds pictures at the end, 10 seconds and whole each, and keeps them in order", async () => {
      const made = await a((s) => addSlides(s, "pics-a", [png(1), png(2)], { userId: "u1", now: 1000 }));
      expect(made.map((m) => [m.seconds, m.fit, m.sort])).toEqual([
        [10, "whole", 0],
        [10, "whole", 1],
      ]);
      const more = await a((s) => addSlides(s, "pics-a", [png(3)], { userId: "u1", now: 2000 }));
      expect(more[0]!.sort).toBe(2);
      expect((await a((s) => listSlides(s, "pics-a"))).map((s) => s.sort)).toEqual([0, 1, 2]);
      const first = (await a((s) => listSlides(s, "pics-a")))[0]!;
      const pic = await a((s) => slidePicture(s, first.id, "pics-a"));
      expect(pic?.mime).toBe("image/png");
      expect(pic!.data[0]).toBe(0x89);
    });

    it("takes pictures only for a screen set to pictures that is still paired", async () => {
      await expect(a((s) => addSlides(s, "menu-a", [png()], { userId: null }))).rejects.toThrow(/set to show pictures/);
      await expect(a((s) => addSlides(s, "gone-a", [png()], { userId: null }))).rejects.toThrow(/isn't here any more/);
      await expect(a((s) => addSlides(s, "nobody", [png()], { userId: null }))).rejects.toThrow(/isn't here any more/);
    });

    it("keeps one business's pictures from another's", async () => {
      await expect(b((s) => addSlides(s, "pics-a", [png()], { userId: null }))).rejects.toThrow(/isn't here any more/);
      expect(await b((s) => listSlides(s, "pics-a"))).toEqual([]);
      const mine = (await a((s) => listSlides(s, "pics-a")))[0]!;
      expect(await b((s) => slidePicture(s, mine.id))).toBeNull();
    });

    it("changes how long, how it fits and the days, and refuses wrong ones with a reason", async () => {
      const slide = (await a((s) => listSlides(s, "pics-a")))[0]!;
      const changed = await a((s) => updateSlide(s, slide.id, { seconds: 25, fit: "fill", from: "2027-03-01", until: "2027-03-31" }));
      expect(changed).toMatchObject({ seconds: 25, fit: "fill", from: "2027-03-01", until: "2027-03-31" });
      await expect(a((s) => updateSlide(s, slide.id, { seconds: 4 }))).rejects.toThrow(/5 to 60 seconds/);
      await expect(a((s) => updateSlide(s, slide.id, { seconds: 61 }))).rejects.toThrow(/5 to 60 seconds/);
      await expect(a((s) => updateSlide(s, slide.id, { seconds: 7.5 }))).rejects.toThrow(/5 to 60 seconds/);
      await expect(a((s) => updateSlide(s, slide.id, { fit: "stretch" }))).rejects.toThrow(/whole picture or fill/);
      await expect(a((s) => updateSlide(s, slide.id, { from: "2027-02-30" }))).rejects.toThrow(/like 2027-03-14/);
      await expect(a((s) => updateSlide(s, slide.id, { until: "2027-02-01" }))).rejects.toThrow(/can't be before/);
      await expect(a((s) => updateSlide(s, "missing", { seconds: 10 }))).rejects.toThrow(/isn't on the screen/);
      // Nothing changed by the refusals.
      expect(await a((s) => listSlides(s, "pics-a"))).toMatchObject([{ seconds: 25, from: "2027-03-01" }, {}, {}]);
    });

    it("shows a slide only on its days: from the first to the last day, both included", async () => {
      const days = async (day: string) => (await a((s) => activeSlides(s, "pics-a", day))).length;
      // Slide 1 shows 1 to 31 March; the other two have no limits.
      expect(await days("2027-02-28")).toBe(2);
      expect(await days("2027-03-01")).toBe(3);
      expect(await days("2027-03-31")).toBe(3);
      expect(await days("2027-04-01")).toBe(2);
      const [first, , third] = await a((s) => listSlides(s, "pics-a"));
      await a((s) => updateSlide(s, third!.id, { from: "2027-04-01" }));
      expect((await a((s) => activeSlides(s, "pics-a", "2027-03-15"))).map((x) => x.id)).toEqual([
        first!.id,
        (await a((s) => listSlides(s, "pics-a")))[1]!.id,
      ]);
    });

    it("moves a slide one place and stops at the ends", async () => {
      const [x, y, z] = (await a((s) => listSlides(s, "pics-a"))).map((s) => s.id);
      expect((await a((s) => moveSlide(s, x!, "down"))).map((s) => s.id)).toEqual([y, x, z]);
      expect((await a((s) => moveSlide(s, x!, "down"))).map((s) => s.id)).toEqual([y, z, x]);
      expect((await a((s) => moveSlide(s, x!, "down"))).map((s) => s.id)).toEqual([y, z, x]);
      expect((await a((s) => moveSlide(s, y!, "up"))).map((s) => s.id)).toEqual([y, z, x]);
      expect((await a((s) => moveSlide(s, x!, "up"))).map((s) => s.id)).toEqual([y, x, z]);
    });

    it("removes a slide with its picture, and the total counts only what is left", async () => {
      const before = await a((s) => slideBytes(s));
      const slide = (await a((s) => listSlides(s, "pics-a")))[0]!;
      expect(await a((s) => removeSlide(s, slide.id))).toBe(true);
      expect(await a((s) => removeSlide(s, slide.id))).toBe(false);
      expect(await admin.kysely.selectFrom("images").select("id").where("id", "=", slide.imageId).execute()).toEqual([]);
      expect(await a((s) => slideBytes(s))).toBeLessThan(before);
    });

    it("holds a screen to 40 pictures", async () => {
      const room = SLIDES_MAX_PER_SCREEN - (await a((s) => listSlides(s, "pics-a"))).length;
      await a((s) =>
        addSlides(
          s,
          "pics-a",
          Array.from({ length: room }, (_, i) => png(i)),
          { userId: null },
        ),
      );
      await expect(a((s) => addSlides(s, "pics-a", [png()], { userId: null }))).rejects.toThrow(/at most 40 pictures/);
    });

    it("holds the pictures of a business to a total", async () => {
      await admin.kysely.deleteFrom("display_slides").where("company_id", "=", "a").execute();
      await a((s) => addSlides(s, "pics-a", [png(1)], { userId: null }));
      const used = await a((s) => slideBytes(s));
      // Room for exactly what is there: one more byte over is refused, the same total is not.
      await expect(a((s) => addSlides(s, "pics-a", [png(2)], { userId: null, totalMax: used + png(2).bytes.length - 1 }))).rejects.toThrow(
        /together/,
      );
      await a((s) => addSlides(s, "pics-a", [png(2)], { userId: null, totalMax: used + png(2).bytes.length }));
    });

    it("is removed with its screen", async () => {
      await b((s) => addSlides(s, "pics-b", [png()], { userId: null }));
      await admin.kysely.deleteFrom("devices").where("id", "=", "pics-b").execute();
      expect(await admin.kysely.selectFrom("display_slides").select("id").where("company_id", "=", "b").execute()).toEqual([]);
    });
  });
}
