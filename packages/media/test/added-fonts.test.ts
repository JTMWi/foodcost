import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addedFontFile,
  addFont,
  ADDED_FONTS_MAX,
  fetchFont,
  fontIdOf,
  fontsFor,
  FONT_SOURCE,
  listAddedFonts,
  removeFont,
  saveMenu,
  type FontGetter,
} from "../src/index.ts";

/* Fonts a business adds by name: what is fetched and refused (a made-up font service), and what is kept per business. */
const woff2 = (n: number) => new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...new Array(60).fill(n)]);
const OFL =
  "Copyright 2010 The Josefin Sans Project Authors\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n";
const META = {
  id: "josefin-sans",
  family: "Josefin Sans",
  subsets: ["latin", "latin-ext", "vietnamese"],
  weights: [100, 300, 400, 600, 700],
  styles: ["italic", "normal"],
  category: "sans-serif",
  license: { type: "OFL-1.1" },
  type: "google",
};
/** A font service that has the files named, and says 404 for the rest. */
function service(files: Record<string, string | Uint8Array>, asked: string[] = []): FontGetter {
  return async (url, opts) => {
    asked.push(url);
    const body = files[url.replace(FONT_SOURCE, "")];
    if (body === undefined) return { status: 404, raw: new Uint8Array(), text: "Not found" };
    const raw = typeof body === "string" ? new TextEncoder().encode(body) : body;
    if (raw.length > opts.maxBytes) throw new Error("The answer was too large.");
    return { status: 200, raw, text: typeof body === "string" ? body : "" };
  };
}
const family = (id: string, meta: object, weights: number[], licence = OFL): Record<string, string | Uint8Array> => {
  const at = `${id}@5.2.8`;
  const files: Record<string, string | Uint8Array> = {
    [`${id}/package.json`]: JSON.stringify({ name: `@fontsource/${id}`, version: "5.2.8" }),
    [`${at}/metadata.json`]: JSON.stringify(meta),
    [`${at}/LICENSE`]: licence,
  };
  for (const w of weights)
    for (const style of ["normal", "italic"])
      for (const subset of ["latin", "latin-ext", "vietnamese"]) files[`${at}/files/${id}-${subset}-${w}-${style}.woff2`] = woff2(w / 100);
  return files;
};
const josefin = () => family("josefin-sans", META, META.weights);

describe("the name that was typed", () => {
  it("becomes the family's id, also from the address of its page", () => {
    expect(fontIdOf("  Josefin Sans ")).toBe("josefin-sans");
    expect(fontIdOf("DM Serif Display")).toBe("dm-serif-display");
    expect(fontIdOf("https://fonts.google.com/specimen/Josefin+Sans?query=jose")).toBe("josefin-sans");
    expect(() => fontIdOf("")).toThrow(/Type the name/);
    expect(() => fontIdOf('Lora"; } body { display: none')).toThrow(/only letters, digits and spaces/);
    expect(() => fontIdOf("../../etc/passwd")).toThrow(/only letters, digits and spaces/);
  });
});

describe("fetching a family", () => {
  it("takes regular and bold with their italics for Latin and Latin Extended, at one version, with the licence text", async () => {
    const asked: string[] = [];
    const font = await fetchFont(service(josefin(), asked), "Josefin Sans");
    expect(font).toMatchObject({ fontId: "josefin-sans", name: "Josefin Sans", mood: "sans", version: "5.2.8", licence: OFL });
    // 2 weights x 2 styles x 2 sets of letters; no Vietnamese, no weight 100.
    expect(font.files.map((f) => f.name).sort()).toEqual(
      ["latin", "latin-ext"].flatMap((set) =>
        ["400-italic", "400-normal", "700-italic", "700-normal"].map((w) => `josefin-sans-${set}-${w}.woff2`),
      ),
    );
    expect(font.faces.match(/@font-face/g)).toHaveLength(8);
    expect(font.faces).toContain('font-family:"Josefin Sans";font-style:italic;font-weight:700');
    expect(font.faces).toContain('src:url("./josefin-sans-latin-700-italic.woff2") format("woff2")');
    // Only the first question is without a version; nothing is asked of any other place.
    expect(asked[0]).toBe(`${FONT_SOURCE}josefin-sans/package.json`);
    expect(asked.slice(1).every((u) => u.startsWith(`${FONT_SOURCE}josefin-sans@5.2.8/`))).toBe(true);
  });

  it("uses the nearest weights of a family without 400 or 700, and no bold when the family has one weight", async () => {
    const light = { ...META, id: "thin-one", family: "Thin One", weights: [300, 600], styles: ["normal"], category: "handwriting" };
    const font = await fetchFont(service(family("thin-one", light, [300, 600])), "Thin One");
    expect(font.mood).toBe("script");
    expect(font.files.map((f) => f.name).sort()).toEqual([
      "thin-one-latin-300-normal.woff2",
      "thin-one-latin-600-normal.woff2",
      "thin-one-latin-ext-300-normal.woff2",
      "thin-one-latin-ext-600-normal.woff2",
    ]);
    // The page asks for 400 and 700 whatever the family calls its weights.
    expect(font.faces).toContain('font-weight:400;font-display:swap;src:url("./thin-one-latin-300-normal.woff2")');
    expect(font.faces).toContain('font-weight:700;font-display:swap;src:url("./thin-one-latin-600-normal.woff2")');
    const single = { ...META, id: "one-weight", family: "One Weight", weights: [400], styles: ["normal"], subsets: ["latin"] };
    const one = await fetchFont(service(family("one-weight", single, [400])), "one weight");
    expect(one.files.map((f) => f.name)).toEqual(["one-weight-latin-400-normal.woff2"]);
  });

  it("refuses, in words for the owner, what it may not keep", async () => {
    await expect(fetchFont(service({}), "Lora")).rejects.toThrow("That font is already in the list.");
    await expect(fetchFont(service({}), "Josefine Sans")).rejects.toThrow(/No Google font with that name was found/);
    const other = family("josefin-sans", { ...META, type: "other" }, [400]);
    await expect(fetchFont(service(other), "Josefin Sans")).rejects.toThrow("Josefin Sans is not a Google font");
    const apache = family("josefin-sans", { ...META, license: { type: "Apache-2.0" } }, [400], "Apache License\nVersion 2.0");
    await expect(fetchFont(service(apache), "Josefin Sans")).rejects.toThrow(/not under the SIL Open Font License/);
    // The metadata says OFL but the licence text that would travel with the files is not it.
    await expect(fetchFont(service(family("josefin-sans", META, [400], "All rights reserved.")), "Josefin Sans")).rejects.toThrow(
      /not under the SIL Open Font License/,
    );
    const greek = family("josefin-sans", { ...META, subsets: ["greek"] }, [400]);
    await expect(fetchFont(service(greek), "Josefin Sans")).rejects.toThrow(/no upright Latin letters/);
    // A family name that could end the quotes of the style sheet is not taken.
    const sly = family("josefin-sans", { ...META, family: 'X";}body{display:none' }, [400]);
    await expect(fetchFont(service(sly), "Josefin Sans")).rejects.toThrow(/can't be read/);
    // Files that are not font files are left out; without the regular one there is no font.
    const broken = josefin();
    for (const k of Object.keys(broken))
      if (k.endsWith(".woff2")) broken[k] = new TextEncoder().encode("<html>not a font</html>".repeat(4));
    await expect(fetchFont(service(broken), "Josefin Sans")).rejects.toThrow(/files of Josefin Sans could not be fetched/);
    const down: FontGetter = async () => {
      throw new Error("That address can't be found.");
    };
    await expect(fetchFont(down, "Josefin Sans")).rejects.toThrow(
      /could not be fetched: That address can't be found\. This server needs to reach/,
    );
  });
});

for (const target of TARGETS) {
  describe(`added fonts on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    beforeAll(async () => {
      let admin: Awaited<ReturnType<typeof target.open>>["admin"];
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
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
    }, 60_000);
    afterAll(async () => close());

    it("keeps a font for the business that added it, and serves its style sheet, licence and files", async () => {
      const fetched = await fetchFont(service(josefin()), "Josefin Sans");
      expect(await a((s) => addFont(s, fetched, { userId: "u1", now: 5 }))).toEqual({
        id: "josefin-sans",
        name: "Josefin Sans",
        mood: "sans",
        added: true,
      });
      expect(await a((s) => listAddedFonts(s))).toEqual([{ id: "josefin-sans", name: "Josefin Sans", mood: "sans", added: true }]);
      expect((await a((s) => fontsFor(s))).get("josefin-sans")?.added).toBe(true);
      expect((await a((s) => fontsFor(s))).get("lora")?.added).toBeUndefined();
      await expect(a((s) => addFont(s, fetched, { userId: "u1" }))).rejects.toThrow("That font is already in the list.");
      expect(await a((s) => addedFontFile(s, "josefin-sans", "faces.css"))).toEqual({
        type: "text/css; charset=utf-8",
        body: fetched.faces,
      });
      expect(await a((s) => addedFontFile(s, "josefin-sans", "LICENSE.txt"))).toEqual({ type: "text/plain; charset=utf-8", body: OFL });
      const file = await a((s) => addedFontFile(s, "josefin-sans", "josefin-sans-latin-700-normal.woff2"));
      expect(file?.type).toBe("font/woff2");
      expect([...(file!.body as Uint8Array)]).toEqual([...woff2(7)]);
      expect(await a((s) => addedFontFile(s, "josefin-sans", "josefin-sans-latin-100-normal.woff2"))).toBeNull();
      expect(await a((s) => addedFontFile(s, "josefin-sans", "../faces.css"))).toBeNull();
      // The other business has none of it.
      expect(await b((s) => listAddedFonts(s))).toEqual([]);
      expect(await b((s) => addedFontFile(s, "josefin-sans", "faces.css"))).toBeNull();
      expect(await b((s) => addedFontFile(s, "josefin-sans", "josefin-sans-latin-700-normal.woff2"))).toBeNull();
    });

    it("lets a menu name a font only while the business has it, and keeps a font a menu uses", async () => {
      await expect(b((s) => saveMenu(s, null, { name: "Theirs", look: { headingFont: "josefin-sans" } }))).rejects.toThrow(
        "Choose a font from the list. Other fonts can't be used.",
      );
      await expect(a((s) => saveMenu(s, null, { name: "Odd", look: { bodyFont: "Not A Font!" } }))).rejects.toThrow(
        /Choose a font from the list/,
      );
      const menu = await a((s) => saveMenu(s, null, { name: "Lunch", look: { headingFont: "josefin-sans", bodyFont: "lora" } }));
      expect(menu.look).toMatchObject({ headingFont: "josefin-sans", bodyFont: "lora" });
      await expect(a((s) => removeFont(s, "josefin-sans"))).rejects.toThrow(
        'Josefin Sans is used by the menu "Lunch". Choose another font there first.',
      );
      await a((s) => saveMenu(s, menu.id, { look: { headingFont: null } }));
      expect(await a((s) => removeFont(s, "josefin-sans"))).toBe(true);
      expect(await a((s) => removeFont(s, "josefin-sans"))).toBe(false);
      expect(await a((s) => listAddedFonts(s))).toEqual([]);
      expect(await a((s) => addedFontFile(s, "josefin-sans", "josefin-sans-latin-700-normal.woff2"))).toBeNull();
    });

    it("stops at the number of fonts a business may add", async () => {
      for (let i = 0; i < ADDED_FONTS_MAX; i++) {
        const id = `made-up-${String.fromCharCode(97 + i)}`;
        const font = await fetchFont(service(family(id, { ...META, id, family: `Made Up ${i}`, weights: [400] }, [400])), id);
        await a((s) => addFont(s, font, { userId: null }));
      }
      const extra = await fetchFont(service(josefin()), "Josefin Sans");
      await expect(a((s) => addFont(s, extra, { userId: null }))).rejects.toThrow(`A business can add ${ADDED_FONTS_MAX} fonts.`);
    });
  });
}
