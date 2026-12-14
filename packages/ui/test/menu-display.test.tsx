import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BuiltMenuView, type BuiltItem, type BuiltLook, type BuiltMenuData } from "../src/menu-display";

/* A built menu drawn from its answer (ADR 0029, phase 6): three styles, one small menu, what shows and what does not. */
const look: BuiltLook = {
  style: "list",
  theme: "light",
  brand: null,
  headingFont: null,
  bodyFont: null,
  title: "",
  textSize: 2,
  showPrices: true,
  showAllergens: true,
  showLogo: true,
};
const item = (id: string, name: string, extra: Partial<BuiltItem> = {}): BuiltItem => ({
  id,
  name,
  description: null,
  priceCents: 700,
  soldOut: false,
  allergens: { known: true, contains: [], mayContain: [] },
  ...extra,
});
const small = (l: Partial<BuiltLook> = {}, more: Partial<BuiltMenuData> = {}): BuiltMenuData => ({
  menuName: "Lunch",
  look: { ...look, ...l },
  currency: "EUR",
  logo: null,
  categories: [
    {
      name: "Starters",
      items: [
        item("1", "Tomato soup", { description: "With basil", allergens: { known: true, contains: ["celery"], mayContain: ["milk"] } }),
        item("2", "Salted nuts", { allergens: { known: false, contains: [], mayContain: [] } }),
      ],
    },
    { name: "Mains", items: [item("3", "Steak", { priceCents: 2450 }), item("4", "Fish pie", { soldOut: true })] },
  ],
  ...more,
});
const draw = (data: BuiltMenuData, extra: { logoSrc?: string | null; notice?: string | null } = {}) =>
  renderToStaticMarkup(
    <BuiltMenuView data={data} fallbackTitle="Bistro" logoSrc={extra.logoSrc ?? null} fontsBase="/screen/fonts/" notice={extra.notice} />,
  );

describe("the three styles draw the same small menu", () => {
  for (const style of ["list", "cards", "board"] as const) {
    it(`${style}: the title, both categories, dishes, prices, allergens and a sold-out dish`, () => {
      const html = draw(small({ style }));
      expect(html).toContain(`mb mb--${style} mb--light mb--size2`);
      expect(html).toContain("<h1>Bistro</h1>");
      expect(html).toContain("<h2>Starters</h2>");
      expect(html).toContain("<h2>Mains</h2>");
      expect(html).toContain("Tomato soup");
      expect(html).toContain("With basil");
      expect(html).toMatch(/7[.,]00/);
      expect(html).toMatch(/24[.,]50/);
      expect(html).toContain("Contains: celery");
      expect(html).toContain("Might contain: milk");
      // Never checked: say to ask, never "free of".
      expect(html).toContain("Ask our staff about allergens");
      // A sold-out dish has no price.
      expect(html).toContain("mb-item mb-item--out");
      expect(html).toContain("Sold out");
      expect(html.match(/mb-price/g)).toHaveLength(3);
    });
  }
});

describe("what the owner switched", () => {
  it("uses the menu's own title, and the site's name when it has none", () => {
    expect(draw(small({ title: "Lunch menu" }))).toContain("<h1>Lunch menu</h1>");
  });
  it("hides prices and allergens when asked", () => {
    const html = draw(small({ showPrices: false, showAllergens: false }));
    expect(html).not.toContain("mb-price");
    expect(html).not.toContain("Contains:");
    expect(html).not.toContain("Ask our staff");
  });
  it("shows the logo only when the menu has the switch on and there is a logo", () => {
    expect(draw(small(), { logoSrc: "/api/screen/menu-logo?v=1" })).toContain('<img class="mb-logo" src="/api/screen/menu-logo?v=1"');
    expect(draw(small({ showLogo: false }, { logo: null }))).not.toContain("mb-logo");
    expect(draw(small(), { logoSrc: null })).not.toContain("mb-logo");
  });
  it("puts the brand colour and the font stacks in custom properties, never inline words", () => {
    const html = draw(small({ brand: "#b4472a", headingFont: "lora" }, { fontStacks: { heading: '"Lora", Georgia, serif', body: null } }));
    expect(html).toContain("--mb-brand:#b4472a");
    expect(html).toContain("--mb-heading-font:&quot;Lora&quot;, Georgia, serif");
    expect(html).not.toContain("--mb-body-font");
    expect(draw(small())).not.toContain("--mb-brand");
  });
  it("says so when the menu is empty, and shows a line when there is no connection", () => {
    expect(draw(small({}, { categories: [] }))).toContain("The menu is empty");
    expect(draw(small(), { notice: "No connection." })).toContain('<p class="mb-note">No connection.</p>');
  });
});

describe("a menu of any length", () => {
  it("draws one dish, and fifty, in every style, each once", () => {
    for (const style of ["list", "cards", "board"] as const) {
      const one = draw(small({ style }, { categories: [{ name: "Only", items: [item("1", "Just one")] }] }));
      expect(one.match(/<article/g)).toHaveLength(1);
      const fifty = draw(
        small(
          { style },
          { categories: [{ name: "Everything", items: Array.from({ length: 50 }, (_, i) => item(String(i), `Dish number ${i}`)) }] },
        ),
      );
      expect(fifty.match(/<article/g)).toHaveLength(50);
      expect(fifty).toContain("Dish number 49");
    }
  });
  it("keeps a very long name and description in the page: the styles let words break and columns shrink", () => {
    const long = "Pappardelle".repeat(12);
    const html = draw(small({}, { categories: [{ name: "Pasta", items: [item("1", long, { description: "Slow".repeat(60) })] }] }));
    expect(html).toContain(long);
    const css = readFileSync(join(import.meta.dirname, "..", "src", "menu-display.css"), "utf8");
    // Text may break anywhere, nothing is wider than its box, and a name and its price never push each other off.
    expect(css).toMatch(/\.mb\s*\{[^}]*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.mb \*\s*\{[^}]*min-width:\s*0/);
    expect(css).toMatch(/\.mb-price\s*\{[^}]*white-space:\s*nowrap/);
    expect(css).toMatch(/\.mb-name\s*\{[^}]*flex:\s*1 1 auto/);
  });

  it("shows price columns side by side under their headers, as words or icons, and leaves a missing price empty", () => {
    const prices = (dine_in: number | null, takeaway: number | null) => ({ prices: { dine_in, takeaway } });
    const menu = (l: Partial<BuiltLook>) =>
      small(l, {
        categories: [
          { name: "Starters", items: [item("1", "Tomato soup", prices(700, 600))] },
          {
            name: "Mains",
            items: [
              item("3", "Steak", { priceCents: 2450, ...prices(2450, null) }),
              item("4", "Fish pie", { soldOut: true, ...prices(1500, 1400) }),
            ],
          },
        ],
      });
    const html = draw(menu({ priceColumns: ["dine_in", "takeaway"] }));
    // One line of headers per category.
    expect(html.match(/mb-line--head/g)).toHaveLength(2);
    expect(html).toMatch(/mb-line--head.*?<span class="mb-col">Dine in<\/span><span class="mb-col">Takeaway<\/span>/);
    // Soup has both prices, steak only the first, and the sold-out pie none: 2 + 1 + 0.
    expect(html.match(/class="mb-price"/g)).toHaveLength(3);
    expect(html).toMatch(/7[.,]00/);
    expect(html).toMatch(/6[.,]00/);
    expect(html).toMatch(/24[.,]50/);
    expect(html).not.toMatch(/15[.,]00|14[.,]00/);
    // Steak's takeaway cell is there, so the columns stay in line, and has no price in it.
    expect(html).toMatch(/24[.,]50[^<]*<\/span><\/span><span class="mb-col"><span class="mb-col-label">Takeaway<\/span><\/span>/);

    const icons = draw(menu({ priceColumns: ["dine_in", "takeaway"], priceHeaders: "icons" }));
    expect(icons).toMatch(/mb-line--head.*?<svg[^>]*aria-label="Dine in"[^>]*data-channel="dine_in"/);
    expect(icons).toMatch(/<svg[^>]*aria-label="Takeaway"/);
    // An icon stands in the middle of its column; a word keeps the prices' right edge.
    expect(icons).toContain('<span class="mb-col mb-col--icon">');
    expect(html).not.toContain("mb-col--icon");
    expect(icons).not.toContain('<span class="mb-col">Dine in</span>');

    // No columns chosen: one price and no header, as before. Prices off: neither.
    const one = draw(menu({ priceColumns: [] }));
    expect(one).not.toContain("mb-line--head");
    expect(one.match(/class="mb-price"/g)).toHaveLength(2);
    const off = draw(menu({ priceColumns: ["dine_in", "takeaway"], showPrices: false }));
    expect(off).not.toContain("mb-prices");
    expect(off).not.toContain("mb-price");
  });
});
