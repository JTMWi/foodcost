import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setNumberFormat } from "../src/numbers";
import {
  allergenText,
  boxText,
  PictureMenuView,
  priceText,
  shrinkFor,
  stageSize,
  type PictureBox,
  type PictureMenuData,
} from "../src/picture-menu";

/* A picture menu drawn from its answer: where the picture fits, what each box says, and when text is made smaller. */
const box = (id: string, kind: PictureBox["kind"], itemId: string, extra: Partial<PictureBox> = {}): PictureBox => ({
  id,
  kind,
  itemId,
  x: 0.7,
  y: 0.2,
  w: 0.2,
  h: 0.05,
  font: null,
  size: 0.04,
  color: "#ffffff",
  bold: false,
  align: "right",
  patch: null,
  ...extra,
});
const opts = { soldOut: "words" as const, money: (cents: number) => `€ ${(cents / 100).toFixed(2)}`, soldOutWords: "Sold out" };
const soup = { name: "Tomato soup", priceCents: 750, soldOut: false };
const gone = { name: "Steak", priceCents: 2400, soldOut: true };

describe("how a price is written", () => {
  const plain = (s: string) => s.replace(/\s/g, " ");
  it("with the currency sign, the number alone, or short: a whole amount without its cents", () => {
    setNumberFormat("nl");
    try {
      expect(plain(priceText(1250, "EUR", "symbol"))).toBe("€ 12,50");
      expect(plain(priceText(1200, "EUR"))).toBe("€ 12,00");
      expect(priceText(1200, "EUR", "plain")).toBe("12,00");
      expect(priceText(1250, "EUR", "plain")).toBe("12,50");
      expect(priceText(1200, "EUR", "short")).toBe("12");
      expect(priceText(1250, "EUR", "short")).toBe("12,50");
      // 5 cents is not a whole amount.
      expect(priceText(5, "EUR", "short")).toBe("0,05");
    } finally {
      setNumberFormat("");
    }
  });
});

describe("where the picture fits", () => {
  it("fills a screen of its own shape", () => {
    expect(stageSize(1920, 1080, 3840, 2160)).toEqual({ width: 1920, height: 1080 });
  });
  it("leaves bars at the sides for a standing picture on a lying screen", () => {
    // Height decides: 1080 / 1920 = 0.5625; width 1080 x 0.5625 = 607.5.
    expect(stageSize(1920, 1080, 1080, 1920)).toEqual({ width: 607.5, height: 1080 });
  });
  it("leaves bars above and below for a wide picture in a narrow room", () => {
    // Width decides: 800 / 1600 = 0.5; height 900 x 0.5 = 450.
    expect(stageSize(800, 1000, 1600, 900)).toEqual({ width: 800, height: 450 });
  });
  it("is nothing while the room or the picture has no size", () => {
    expect(stageSize(0, 0, 1920, 1080)).toEqual({ width: 0, height: 0 });
  });
});

describe("text that has to fit", () => {
  it("stays as it is when it fits", () => {
    expect(shrinkFor(180, 200)).toBe(1);
    expect(shrinkFor(200, 200)).toBe(1);
  });
  it("is made smaller by what is missing, rounded down so it surely fits", () => {
    // 200 px of room for 250 px of text: 0.8.
    expect(shrinkFor(250, 200)).toBe(0.8);
    // 200 / 230 = 0.8695…: 0.86, not 0.87.
    expect(shrinkFor(230, 200)).toBe(0.86);
  });
  it("is never under six tenths of its size", () => {
    expect(shrinkFor(1000, 200)).toBe(0.6);
  });
});

describe("what a box says", () => {
  it("a price box: the price, or the words for a sold-out dish, or nothing when the menu says so", () => {
    expect(boxText(box("a", "price", "s"), soup, opts)).toEqual({ text: "€ 7.50", dim: false });
    expect(boxText(box("a", "price", "s"), gone, opts)).toEqual({ text: "Sold out", dim: false });
    expect(boxText(box("a", "price", "s"), gone, { ...opts, soldOut: "nothing" })).toEqual({ text: "", dim: false });
    expect(boxText(box("a", "price", "s"), { ...soup, priceCents: null }, opts)).toEqual({ text: "", dim: false });
  });
  it("a name box: the name, dimmed while the dish is sold out", () => {
    expect(boxText(box("a", "name", "s"), soup, opts)).toEqual({ text: "Tomato soup", dim: false });
    expect(boxText(box("a", "name", "s"), gone, opts)).toEqual({ text: "Steak", dim: true });
  });
  it("a sold-out mark: only while the dish is sold out", () => {
    expect(boxText(box("a", "soldout", "s"), soup, opts)).toEqual({ text: "", dim: false });
    expect(boxText(box("a", "soldout", "s"), gone, opts)).toEqual({ text: "Sold out", dim: false });
  });
  it("a price box with its own kind of price: that price, nothing when the dish has none there, and sold out all the same", () => {
    const three = { ...soup, prices: { dine_in: 750, takeaway: 650, delivery: null } };
    expect(boxText(box("a", "price", "s"), three, opts).text).toBe("€ 7.50");
    expect(boxText(box("a", "price", "s", { channel: "takeaway" }), three, opts).text).toBe("€ 6.50");
    expect(boxText(box("a", "price", "s", { channel: "delivery" }), three, opts).text).toBe("");
    // An older answer has no prices per kind: the box stays empty, it never shows another kind's price.
    expect(boxText(box("a", "price", "s", { channel: "takeaway" }), soup, opts).text).toBe("");
    expect(boxText(box("a", "price", "s", { channel: "takeaway" }), { ...three, soldOut: true }, opts).text).toBe("Sold out");
  });
  it("a header: the word for its own kind of price, or for the menu's, and no dish", () => {
    const words = (c: string) => ({ dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" })[c]!;
    const with_ = { ...opts, channel: "dine_in" as const, channelWords: words };
    expect(boxText(box("h", "channel", "", { channel: "delivery" }), undefined, with_)).toEqual({ text: "Delivery", dim: false });
    expect(boxText(box("h", "channel", ""), undefined, with_)).toEqual({ text: "Dine in", dim: false });
    // No kind of its own and a menu that names none (an older answer): nothing.
    expect(boxText(box("h", "channel", ""), undefined, { ...opts, channelWords: words }).text).toBe("");
  });
  it("a description and allergens of the dish, and a note's own words whatever the dish", () => {
    const allergens = (a: { known: boolean; contains: string[] }) => (a.known ? `Contains: ${a.contains.join(", ")}` : "Ask");
    const full = { ...soup, description: "With basil", allergens: { known: true, contains: ["celery"], mayContain: [] } };
    expect(boxText(box("a", "description", "s"), full, opts)).toEqual({ text: "With basil", dim: false });
    expect(boxText(box("a", "description", "s"), soup, opts)).toEqual({ text: "", dim: false });
    expect(boxText(box("a", "allergens", "s"), full, { ...opts, allergens })).toEqual({ text: "Contains: celery", dim: false });
    // A dish from an older answer has no allergens with it: the box stays empty, it never guesses.
    expect(boxText(box("a", "allergens", "s"), soup, { ...opts, allergens })).toEqual({ text: "", dim: false });
    expect(boxText(box("a", "note", "", { text: "Soup of the day" }), undefined, opts)).toEqual({ text: "Soup of the day", dim: false });
  });

  it("says what a dish contains and might contain, asks to ask staff while something was never checked, and never says free of", () => {
    expect(allergenText({ known: true, contains: ["milk", "eggs"], mayContain: ["nuts"] })).toBe(
      "Contains: milk, eggs. Might contain: tree nuts",
    );
    expect(allergenText({ known: true, contains: [], mayContain: ["nuts"] })).toBe("Might contain: tree nuts");
    expect(allergenText({ known: false, contains: ["milk"], mayContain: [] })).toBe("Ask our staff about allergens");
    expect(allergenText({ known: true, contains: [], mayContain: [] })).toBe("");
  });

  it("nothing at all for a dish that is gone", () => {
    for (const kind of ["price", "name", "soldout"] as const)
      expect(boxText(box("a", kind, "s"), undefined, opts)).toEqual({ text: "", dim: false });
  });
});

describe("the menu as drawn", () => {
  const data: PictureMenuData = {
    menuName: "Board",
    currency: "EUR",
    picture: { id: "img1", width: 1920, height: 1080 },
    bars: "#101010",
    soldOut: "words",
    boxes: [
      box("b1", "price", "soup", { font: "lora", patch: "#222222", bold: true }),
      box("b2", "name", "steak", { align: "left" }),
      box("b3", "price", "steak"),
      box("b4", "price", "removed"),
    ],
    dishes: { soup, steak: gone },
    fontStacks: { lora: '"Lora", Georgia, serif' },
  };

  it("places each box as a share of the picture, with its colour, patch and font, and text as text", () => {
    const html = renderToStaticMarkup(
      <PictureMenuView data={data} pictureSrc="/api/screen/menu-picture/img1" fontsBase="/screen/fonts/" />,
    );
    expect(html).toContain('src="/api/screen/menu-picture/img1"');
    expect(html).toContain('alt="Board"');
    expect(html).toContain(
      "left:70%;top:20%;width:20%;height:5%;color:#ffffff;background:#222222;font-family:&quot;Lora&quot;, Georgia, serif",
    );
    expect(html).toContain("pm-box--name pm-box--left pm-box--dim");
    expect(html).toContain("<span>Steak</span>");
    expect(html).toContain("<span>Sold out</span>");
    // The removed dish's box is there and empty.
    expect(html).toMatch(/data-box="b4"><span><\/span>/);
    expect(html).not.toContain("2400");
  });

  it("shows only the bars while there is no picture, and the editor's grey words for an empty box", () => {
    const none = renderToStaticMarkup(<PictureMenuView data={{ ...data, picture: null }} pictureSrc={null} fontsBase="/f/" />);
    expect(none).not.toContain("pm-stage");
    expect(none).toContain("background:#101010");
    const ghost = renderToStaticMarkup(
      <PictureMenuView data={data} pictureSrc="/p" fontsBase="/f/" fill="frame" ghostText={() => "No dish"} notice="No connection" />,
    );
    expect(ghost).toMatch(/pm-box--ghost" [^>]*data-box="b4"><span>No dish<\/span>/);
    expect(ghost).toContain('<p class="pm-note">No connection</p>');
    expect(ghost).toContain('class="pm"');
  });

  it("draws three price columns from one answer, with a header as a word or as an icon with the word as its label", () => {
    const html = renderToStaticMarkup(
      <PictureMenuView
        data={{
          ...data,
          channel: "dine_in",
          boxes: [
            box("p1", "price", "soup"),
            box("p2", "price", "soup", { channel: "takeaway" }),
            box("p3", "price", "soup", { channel: "delivery" }),
            box("h1", "channel", ""),
            box("h2", "channel", "", { channel: "takeaway", icon: true }),
            box("h3", "channel", "", { channel: "delivery", icon: true }),
          ],
          dishes: { soup: { ...soup, prices: { takeaway: 650, delivery: 900 } } },
        }}
        pictureSrc="/p"
        fontsBase="/f/"
      />,
    );
    expect(html).toMatch(/data-box="p1"><span>[^<]*7[.,]50[^<]*<\/span>/);
    expect(html).toMatch(/data-box="p2"><span>[^<]*6[.,]50[^<]*<\/span>/);
    expect(html).toMatch(/data-box="p3"><span>[^<]*9[.,]00[^<]*<\/span>/);
    expect(html).toMatch(/data-box="h1"><span>Dine in<\/span>/);
    expect(html).toMatch(/data-box="h2"><span><svg[^>]*aria-label="Takeaway"[^>]*data-channel="takeaway"/);
    expect(html).toMatch(/data-box="h3"><span><svg[^>]*aria-label="Delivery"[^>]*data-channel="delivery"/);
    // An icon takes the colour of its box: it draws with the text colour.
    expect(html).toContain('stroke="currentColor"');
  });
});
