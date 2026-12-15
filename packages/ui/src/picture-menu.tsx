import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { allergenNames } from "./allergen-words";
import { ChannelIcon, channelWords, type Channel } from "./channel-icon";
export type { Channel };
import { numberFormatter } from "./numbers";
import { t } from "./texts";
import "./picture-menu.css";

/*
 * A picture menu (ADR 0029, amendment "picture with data boxes"): the owner's own artwork with live boxes on it. The paired screen and
 * the back office editor both draw this component from the same shape, so what the owner places is what the TV shows. A box's place is a
 * fraction of the picture and its text a fraction of the picture's height; the component measures the room it has and works out pixels,
 * without container units, so an older TV browser draws it too. Customer fields only.
 */
export interface PictureBox {
  id: string;
  kind: "price" | "name" | "soldout" | "description" | "allergens" | "note" | "channel";
  /** Empty for a note. */
  itemId: string;
  /** The words of a note. */
  text?: string;
  /** Which kind of price a price box or a header shows; null or left out = the menu's own. */
  channel?: Channel | null;
  /** A header drawn as its icon instead of the word. */
  icon?: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  font: string | null;
  size: number;
  color: string;
  bold: boolean;
  align: "left" | "center" | "right";
  patch: string | null;
}
export interface PictureDish {
  name: string;
  priceCents: number | null;
  /** The price per kind of sale, for a box that names its own. */
  prices?: Partial<Record<Channel, number | null>>;
  soldOut: boolean;
  description?: string | null;
  allergens?: { known: boolean; contains: string[]; mayContain: string[] };
}
export interface PictureMenuData {
  menuName: string;
  currency: string;
  picture: { id: string; width: number; height: number } | null;
  bars: string;
  soldOut: "words" | "nothing";
  /** The menu's own kind of price; a screen that still has an older answer has none, and a header without its own kind then shows nothing. */
  channel?: Channel;
  /** How prices are written; a screen that still has an older answer gets the currency sign. */
  priceFormat?: PriceFormat;
  boxes: PictureBox[];
  dishes: Record<string, PictureDish>;
  fontStacks: Record<string, string>;
  /** The fonts of this menu that the business added itself. */
  ownFonts?: string[];
}

export type PriceFormat = "symbol" | "plain" | "short";

/**
 * A price as the menu wants it written: "symbol" with the currency sign, "plain" the number alone with two decimals, "short" the number
 * alone and a whole amount without its cents (12 and 12,50). The decimal mark follows the business's number style in all three.
 */
export function priceText(cents: number, currency: string, format: PriceFormat = "symbol"): string {
  if (format === "symbol") return numberFormatter({ style: "currency", currency }).format(cents / 100);
  const whole = format === "short" && cents % 100 === 0;
  return numberFormatter({ minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(cents / 100);
}

/** Text is never drawn under this part of its size: a price that still does not fit is cut at the box's edge. */
export const SHRINK_FLOOR = 0.6;

/** The largest size, in pixels, at which a picture of `pw` x `ph` shows whole in a room of `cw` x `ch`. */
export function stageSize(cw: number, ch: number, pw: number, ph: number): { width: number; height: number } {
  if (!(cw > 0 && ch > 0 && pw > 0 && ph > 0)) return { width: 0, height: 0 };
  const scale = Math.min(cw / pw, ch / ph);
  return { width: pw * scale, height: ph * scale };
}

/** By how much a line that needs `needed` pixels is made smaller to fit `room` pixels: 1 when it fits, never under the floor. */
export function shrinkFor(needed: number, room: number): number {
  if (!(needed > 0 && room > 0) || needed <= room) return 1;
  return Math.max(SHRINK_FLOOR, Math.floor((room / needed) * 100) / 100);
}

/**
 * What a box shows for its dish now. A dish that is gone (archived, hidden from displays, removed) shows nothing. A sold-out dish: its
 * price box says "Sold out" or nothing, as the menu is set; its name is dimmed; its sold-out mark appears.
 */
export function boxText(
  box: Pick<PictureBox, "kind" | "text" | "channel">,
  dish: PictureDish | undefined,
  opts: {
    soldOut: "words" | "nothing";
    money: (cents: number) => string;
    soldOutWords: string;
    /** What an allergens box says for a dish; left out, such a box shows nothing. */
    allergens?: (a: NonNullable<PictureDish["allergens"]>) => string;
    /** The menu's own kind of price, and the word for each kind (for a header). */
    channel?: Channel;
    channelWords?: (channel: Channel) => string;
  },
): { text: string; dim: boolean } {
  // A header belongs to no dish: the word for its kind of price, or for the menu's.
  if (box.kind === "channel") {
    const channel = box.channel ?? opts.channel;
    return { text: channel && opts.channelWords ? opts.channelWords(channel) : "", dim: false };
  }
  // A note is the owner's own words and belongs to no dish.
  if (box.kind === "note") return { text: box.text ?? "", dim: false };
  if (!dish) return { text: "", dim: false };
  if (box.kind === "description") return { text: dish.description ?? "", dim: dish.soldOut };
  if (box.kind === "allergens") return { text: dish.allergens && opts.allergens ? opts.allergens(dish.allergens) : "", dim: dish.soldOut };
  if (box.kind === "name") return { text: dish.name, dim: dish.soldOut };
  if (box.kind === "soldout") return { text: dish.soldOut ? opts.soldOutWords : "", dim: false };
  if (dish.soldOut) return { text: opts.soldOut === "words" ? opts.soldOutWords : "", dim: false };
  // A price box with its own kind of price reads that price; a dish without one in that kind shows nothing.
  const cents = box.channel ? (dish.prices?.[box.channel] ?? null) : dish.priceCents;
  return { text: cents == null ? "" : opts.money(cents), dim: false };
}

/**
 * What a guest reads in an allergens box: what the dish contains and might contain, or "ask our staff" while any ingredient was never
 * checked. A checked dish with none says nothing: an empty box is never read as "free of".
 */
export function allergenText(a: NonNullable<PictureDish["allergens"]>): string {
  if (!a.known) return t("menuDisplay.askStaff");
  return [
    a.contains.length ? t("menuDisplay.contains", { list: allergenNames(a.contains) }) : "",
    a.mayContain.length ? t("menuDisplay.mayContain", { list: allergenNames(a.mayContain) }) : "",
  ]
    .filter(Boolean)
    .join(". ");
}

/** Loads the style sheet of each font family once (served by this server, next to the page). */
function useFonts(base: string, ids: string[], own: string[] = [], ownBase?: string): number {
  const key = [...new Set(ids)].sort().join(",");
  const ownKey = own.join(",");
  const [loaded, setLoaded] = useState(0);
  useEffect(() => {
    const mine = ownKey.split(",");
    for (const id of key.split(",").filter(Boolean)) {
      if (document.querySelector(`link[data-menu-font="${id}"]`)) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      // A font the business added itself comes from the business's own font address, still on this server.
      link.href = `${ownBase && mine.includes(id) ? ownBase : base}${id}/faces.css`;
      link.dataset.menuFont = id;
      document.head.appendChild(link);
    }
    // A font that arrives later changes how wide a price is, so the boxes are measured again.
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (!fonts?.addEventListener) return;
    const again = () => setLoaded((n) => n + 1);
    fonts.addEventListener("loadingdone", again);
    return () => fonts.removeEventListener("loadingdone", again);
  }, [base, key, ownKey, ownBase]);
  return loaded;
}

/** The room the menu has, in pixels, kept up to date. */
function useRoom(ref: { current: HTMLElement | null }): { width: number; height: number } {
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () =>
      setRoom((r) => (r.width === el.clientWidth && r.height === el.clientHeight ? r : { width: el.clientWidth, height: el.clientHeight }));
    read();
    window.addEventListener("resize", read);
    const watcher = typeof ResizeObserver === "function" ? new ResizeObserver(read) : null;
    watcher?.observe(el);
    return () => {
      window.removeEventListener("resize", read);
      watcher?.disconnect();
    };
  }, [ref]);
  return room;
}

function BoxView(props: {
  box: PictureBox;
  text: string;
  /** A header shown as its icon: the kind of price to draw. */
  icon?: Channel | null;
  dim: boolean;
  ghost: boolean;
  stack: string | undefined;
  stageHeight: number;
  again: number;
  onShrunk?: (id: string, shrunk: boolean) => void;
}) {
  const { box, text, icon, dim, ghost, stack, stageHeight, again, onShrunk } = props;
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLSpanElement | null>(null);
  const base = box.size * stageHeight;
  // The text size is set here and not by React, because it is measured at full size first and then made smaller until it fits.
  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    o.style.fontSize = `${base}px`;
    let scale = 1;
    if (box.kind !== "price" && box.kind !== "soldout" && box.kind !== "channel") {
      // A name, a description, allergens and a note wrap inside their box; it is made smaller only while it is still taller or wider than the box.
      while (scale > SHRINK_FLOOR && (i.offsetHeight > o.clientHeight + 1 || i.offsetWidth > o.clientWidth + 1)) {
        scale = Math.max(SHRINK_FLOOR, Math.round((scale - 0.05) * 100) / 100);
        o.style.fontSize = `${base * scale}px`;
      }
    } else {
      scale = shrinkFor(i.offsetWidth, o.clientWidth);
      o.style.fontSize = `${base * scale}px`;
    }
    onShrunk?.(box.id, scale < 1);
  }, [base, text, icon, box.kind, box.id, box.w, box.h, box.bold, box.font, stack, again, onShrunk]);
  const style: CSSProperties = {
    left: `${box.x * 100}%`,
    top: `${box.y * 100}%`,
    width: `${box.w * 100}%`,
    height: `${box.h * 100}%`,
    color: box.color,
  };
  if (box.patch) style.background = box.patch;
  if (stack) style.fontFamily = stack;
  const classes = ["pm-box", `pm-box--${box.kind}`, `pm-box--${box.align}`];
  if (box.bold) classes.push("pm-box--bold");
  if (dim) classes.push("pm-box--dim");
  if (ghost) classes.push("pm-box--ghost");
  return (
    <div ref={outer} className={classes.join(" ")} style={style} data-box={box.id}>
      <span ref={inner}>{icon ? <ChannelIcon channel={icon} /> : text}</span>
    </div>
  );
}

export function PictureMenuView(props: {
  data: PictureMenuData;
  /** Where the artwork is served, with its id in the address; null shows only the bars. */
  pictureSrc: string | null;
  /** Where the font folders are (the screen app's `/screen/fonts/`). */
  fontsBase: string;
  /** Where the fonts the business added itself are served (the same folders, behind the page's own sign-in). */
  ownFontsBase?: string;
  /** "screen" fills the window; "frame" fills the element it is in. */
  fill?: "screen" | "frame";
  /** Shows a small "no connection" line above the menu. */
  notice?: string | null;
  /** The editor: what an empty box shows in grey, so a sold-out mark or a box without a dish can be seen and placed. */
  ghostText?: (box: PictureBox) => string;
  /** Told after each drawing whether a box's text had to be made smaller to fit. */
  onShrunk?: (id: string, shrunk: boolean) => void;
  /** The element the boxes are placed in (the editor measures drags against it). */
  stageRef?: Ref<HTMLDivElement>;
  /** Drawn over the boxes, in the same stage (the editor's handles). */
  children?: ReactNode;
}) {
  const { data, pictureSrc, fontsBase, ownFontsBase, notice, ghostText, onShrunk, stageRef, children } = props;
  const room = useRef<HTMLDivElement | null>(null);
  const { width, height } = useRoom(room);
  const fontsLoaded = useFonts(
    fontsBase,
    data.boxes.map((b) => b.font).filter((f): f is string => !!f),
    data.ownFonts,
    ownFontsBase,
  );
  // The picture's own size wins over the saved one once it has loaded (a picture turned by its camera data is the shape the browser shows).
  const [natural, setNatural] = useState<{ id: string; width: number; height: number } | null>(null);
  const shape = natural && natural.id === data.picture?.id ? natural : data.picture;
  const stage = shape ? stageSize(width, height, shape.width, shape.height) : { width: 0, height: 0 };
  const money = (cents: number) => priceText(cents, data.currency, data.priceFormat);
  const soldOutWords = t("menuDisplay.soldOut");
  return (
    <div ref={room} className={props.fill === "frame" ? "pm" : "pm pm--screen"} style={{ background: data.bars }}>
      {notice ? <p className="pm-note">{notice}</p> : null}
      {data.picture ? (
        <div ref={stageRef} className="pm-stage" style={{ width: `${stage.width}px`, height: `${stage.height}px` }}>
          {pictureSrc ? (
            <img
              className="pm-picture"
              src={pictureSrc}
              alt={data.menuName}
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0)
                  setNatural({ id: data.picture!.id, width: img.naturalWidth, height: img.naturalHeight });
              }}
            />
          ) : null}
          {data.boxes.map((box) => {
            const shown = boxText(box, data.dishes[box.itemId], {
              soldOut: data.soldOut,
              money,
              soldOutWords,
              allergens: allergenText,
              channel: data.channel,
              channelWords,
            });
            const ghost = shown.text === "" && !!ghostText;
            return (
              <BoxView
                key={box.id}
                box={box}
                text={ghost ? ghostText(box) : shown.text}
                icon={box.kind === "channel" && box.icon ? (box.channel ?? data.channel ?? null) : null}
                dim={shown.dim}
                ghost={ghost}
                stack={box.font ? data.fontStacks[box.font] : undefined}
                stageHeight={stage.height}
                again={fontsLoaded + stage.width}
                onShrunk={onShrunk}
              />
            );
          })}
          {children}
        </div>
      ) : null}
    </div>
  );
}
