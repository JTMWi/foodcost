import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  EmptyState,
  Actions,
  Button,
  FilterChips,
  newId,
  Notice,
  RecordGate,
  SelectField,
  TextField,
  textsOf,
  ToggleChips,
  useLeaveWarning,
  useRecord,
} from "@foodcost/ui";
import { PictureMenuView, priceText, type PictureBox, type PictureMenuData, type PriceFormat } from "@foodcost/ui/picture-menu";
import { api, ApiError, errorText } from "../api.ts";
import {
  BIG_STEP,
  guideAt,
  readGuides,
  type Guides,
  columnBelow,
  type Dish,
  dishesAfter,
  hardToRead,
  keepInside,
  moved,
  pixelAt,
  type Pixels,
  sameBelow,
  sized,
  snapped,
  STEP,
} from "../picture-boxes.ts";
import { loadPixels } from "../picture-pixels.ts";
import en from "../locales/en/pictureMenu.json";

const t = textsOf("admin", en);

type Channel = "dine_in" | "takeaway" | "delivery";
export interface PictureLayout {
  bars: string;
  soldOut: "words" | "nothing";
  price?: PriceFormat;
  boxes: PictureBox[];
}
export interface PictureMenu {
  id: string;
  name: string;
  channel: Channel;
  kind: "picture";
  picture: { imageId: string; width: number; height: number } | null;
  layout: PictureLayout;
  /** True when the layout from before the last save is kept on the server. */
  canPutBack?: boolean;
}
interface Font {
  id: string;
  name: string;
  mood: string;
  /** True for a font the business added by name. */
  added?: boolean;
}

const CHANNELS = () => [
  { value: "dine_in" as const, label: t("pictureMenu.channelDineIn") },
  { value: "takeaway" as const, label: t("pictureMenu.channelTakeaway") },
  { value: "delivery" as const, label: t("pictureMenu.channelDelivery") },
];
/** What shows while a font loads, by the font's mood (the screen gets the same idea from the server). */
const GENERIC: Record<string, string> = { serif: "serif", slab: "serif", script: "cursive" };
const stackOf = (f: Font) => `"${f.name}", ${GENERIC[f.mood] ?? "sans-serif"}`;
const COLOUR = /^#[0-9a-fA-F]{6}$/;

/** Sends the design as the body, as the server wants it (a size up front, no wrapping). */
async function sendPicture(menuId: string, file: File, page: number): Promise<{ menu: PictureMenu; pages: number }> {
  let res: Response;
  try {
    res = await fetch(`/api/kitchen/menus/${menuId}/picture?page=${page}`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, t("pictureMenu.cantReach"));
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; field?: string; menu?: PictureMenu; pages?: number };
  if (!res.ok || !data.menu) throw new ApiError(res.status, data.error ?? t("pictureMenu.notSaved"), data.field ?? null);
  return { menu: data.menu, pages: data.pages ?? 1 };
}

/**
 * A picture menu in the back office (ADR 0029, amendment "picture with data boxes"): first the name and the design, then the editor.
 * Not a design tool: boxes on a picture, nothing else.
 */
export function PictureMenuScreen(props: {
  menu: PictureMenu | null;
  fonts: Font[];
  /** The name of a font's mood in the person's language. */
  moodName: (mood: string) => string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const [menu, setMenu] = useState<PictureMenu | null>(props.menu);
  const [pages, setPages] = useState<{ file: File; count: number; page: number } | null>(null);
  const [kinds, setKinds] = useState<Channel[]>([]);
  if (!menu)
    return (
      <NewPictureMenu
        onCancel={props.onCancel}
        onMade={(made, file, count, chosen) => {
          setMenu(made);
          // One kind is simply the menu's own; several are what "Add a price" starts with.
          setKinds(chosen.length > 1 ? chosen : []);
          if (count > 1) setPages({ file, count, page: 1 });
        }}
      />
    );
  return (
    <Loaded
      key={menu.id}
      menu={menu}
      pages={pages}
      kinds={kinds}
      fonts={props.fonts}
      moodName={props.moodName}
      onDone={props.onDone}
      onCancel={props.onCancel}
    />
  );
}

const DESIGN_FILES = ".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf";

/** A file field that also takes a file dropped on it. What kind of file it is stays the server's to judge. */
export function FileDrop(props: {
  id: string;
  label: string;
  file: File | null;
  onFile: (file: File | null) => void;
  error?: string | null;
}) {
  const [over, setOver] = useState(false);
  const [many, setMany] = useState(false);
  const stay = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(true);
  };
  function drop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setOver(false);
    const files = e.dataTransfer?.files;
    setMany(!!files && files.length > 1);
    if (files && files.length === 1) props.onFile(files[0]!);
  }
  return (
    <div
      className={over ? "fc-field pe-drop pe-drop--over" : "fc-field pe-drop"}
      onDragEnter={stay}
      onDragOver={stay}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
    >
      <label htmlFor={props.id}>{props.label}</label>
      <input
        id={props.id}
        type="file"
        accept={DESIGN_FILES}
        aria-invalid={props.error ? true : undefined}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          setMany(false);
          props.onFile(e.target.files?.[0] ?? null);
        }}
      />
      <span className="fc-line__sub">{props.file ? t("pictureMenu.dropChosen", { name: props.file.name }) : t("pictureMenu.drop")}</span>
      {many ? <span className="fc-field__error">{t("pictureMenu.dropOne")}</span> : null}
      {props.error ? <span className="fc-field__error">{props.error}</span> : null}
    </div>
  );
}

/** The kinds of price in the order they are always shown. */
const inOrder = (kinds: Channel[]) =>
  CHANNELS()
    .map((c) => c.value)
    .filter((c) => kinds.includes(c));

function NewPictureMenu({
  onMade,
  onCancel,
}: {
  onMade: (menu: PictureMenu, file: File, pages: number, kinds: Channel[]) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [kinds, setKinds] = useState<Channel[]>(["dine_in"]);
  // The menu's own kind is the first one chosen; the others get their boxes in the editor.
  const channel = inOrder(kinds)[0] ?? "dine_in";
  const [file, setFile] = useState<File | null>(null);
  const [made, setMade] = useState<PictureMenu | null>(null);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  async function make(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!file) return setError({ field: "file", message: t("pictureMenu.chooseFile") });
    setBusy(true);
    try {
      // A menu that was made while its picture was refused is used again, so a second try does not leave an empty menu behind.
      const menu =
        made ?? (await api<{ menu: PictureMenu }>("/kitchen/menus", { method: "POST", body: { name, channel, kind: "picture" } })).menu;
      setMade(menu);
      const sent = await sendPicture(menu.id, file, 1);
      onMade(sent.menu, file, sent.pages, inOrder(kinds));
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : null, message: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  const bad = (field: string) => (error?.field === field ? error.message : null);
  return (
    <form onSubmit={make} noValidate>
      <h3>{t("pictureMenu.newTitle")}</h3>
      <p className="fc-line__sub">{t("pictureMenu.newIntro")}</p>
      <p className="fc-line__sub">{t("pictureMenu.brief")}</p>
      {error && !["name", "file"].includes(error.field ?? "") ? (
        <Notice tone="error" toast>
          {error.message}
        </Notice>
      ) : null}
      <TextField
        label={t("pictureMenu.name")}
        value={name}
        onChange={setName}
        hint={t("pictureMenu.nameHint")}
        error={bad("name")}
        required
      />
      {/* At least one kind stays chosen: the last one can't be switched off. */}
      <ToggleChips label={t("pictureMenu.kinds")} value={kinds} onChange={(v) => setKinds(v.length ? v : kinds)} options={CHANNELS()} />
      <p className="fc-line__sub">{t("pictureMenu.kindsHint")}</p>
      <FileDrop id="picture-menu-file" label={t("pictureMenu.file")} file={file} onFile={setFile} error={bad("file")} />
      <Actions>
        <Button type="submit" disabled={busy}>
          {busy ? t("pictureMenu.making") : t("pictureMenu.make")}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t("pictureMenu.cancel")}
        </Button>
      </Actions>
    </form>
  );
}

/** The editor is live only once the dishes its boxes can name are here. */
function Loaded(props: {
  menu: PictureMenu;
  pages: { file: File; count: number; page: number } | null;
  /** The kinds of price a new price box is made for; none = the menu's own. */
  kinds?: Channel[];
  fonts: Font[];
  moodName: (mood: string) => string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const record = useRecord<{ dishes: Dish[]; currency: string }>(
    () => api(`/kitchen/menus/${props.menu.id}/dishes`),
    `picture-menu-${props.menu.id}`,
  );
  return <RecordGate record={record}>{(loaded) => <Editor {...props} dishes={loaded!.dishes} currency={loaded!.currency} />}</RecordGate>;
}

/** A number typed as a percentage; what is typed stays as typed while it is a number, and follows the box when the box moves. */
function PercentField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const shown = (v: number) => String(Math.round(v * 10000) / 100);
  const [text, setText] = useState(shown(value));
  useEffect(() => {
    setText((now) => (Math.abs(Number(now.replace(",", ".")) / 100 - value) < 0.00005 ? now : shown(value)));
  }, [value]);
  return (
    <TextField
      label={label}
      value={text}
      inputMode="decimal"
      autoComplete="off"
      onChange={(v) => {
        setText(v);
        const n = Number(v.replace(",", "."));
        if (v.trim() !== "" && Number.isFinite(n)) onChange(n / 100);
      }}
    />
  );
}

function Editor(props: {
  menu: PictureMenu;
  pages: { file: File; count: number; page: number } | null;
  /** The kinds of price a new price box is made for; none = the menu's own. */
  kinds?: Channel[];
  fonts: Font[];
  moodName: (mood: string) => string;
  dishes: Dish[];
  currency: string;
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { fonts, moodName, dishes, currency, onDone, onCancel } = props;
  const [menu, setMenu] = useState(props.menu);
  const [name, setName] = useState(menu.name);
  const [channel, setChannel] = useState<Channel>(menu.channel);
  const [kinds, setKinds] = useState<Channel[]>(props.kinds ?? []);
  const [bars, setBars] = useState(menu.layout.bars);
  const [soldOut, setSoldOut] = useState(menu.layout.soldOut);
  const [price, setPrice] = useState<PriceFormat>(menu.layout.price ?? "symbol");
  const [boxes, setBoxes] = useState<PictureBox[]>(menu.layout.boxes);
  const [pixels, setPixels] = useState<Pixels | null>(null);
  /** Which colour the next click on the picture sets. */
  const [picking, setPicking] = useState<"color" | "patch" | "bars" | null>(null);
  const [rows, setRows] = useState("");
  const [gap, setGap] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [shrunk, setShrunk] = useState<ReadonlySet<string>>(new Set());
  const [pages, setPages] = useState(props.pages);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [layoutFile, setLayoutFile] = useState<File | null>(null);
  // Guide lines are the editor's own: kept in this browser per menu, never saved with the menu or sent to a screen.
  const guidesKey = `foodcost.admin.guides.${menu.id}`;
  const [guides, setGuidesNow] = useState<Guides>(() => {
    try {
      return readGuides(localStorage.getItem(guidesKey));
    } catch {
      return readGuides(null);
    }
  });
  const setGuides = (fn: (g: Guides) => Guides) =>
    setGuidesNow((now) => {
      const next = fn(now);
      try {
        localStorage.setItem(guidesKey, JSON.stringify(next));
      } catch {
        // A browser that keeps nothing still has the lines until the page is left.
      }
      return next;
    });
  const guideDrag = useRef<{ way: keyof Guides; at: number } | null>(null);
  const stage = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ id: string; mode: "move" | "size"; startX: number; startY: number; box: PictureBox } | null>(null);
  const leave = useLeaveWarning();

  const pictureSrc = menu.picture ? `/api/kitchen/menus/${menu.id}/picture?v=${encodeURIComponent(menu.picture.imageId)}` : null;
  useEffect(() => {
    let live = true;
    setPixels(null);
    if (pictureSrc) void loadPixels(pictureSrc).then((p) => live && setPixels(p));
    return () => void (live = false);
  }, [pictureSrc]);

  const byId = useMemo(() => new Map(dishes.map((d) => [d.id, d])), [dishes]);
  /** A header and a note belong to no dish. */
  const noDish = (kind: PictureBox["kind"]) => kind === "note" || kind === "channel";
  const channelName = (c: Channel) => CHANNELS().find((o) => o.value === c)!.label;
  const selected = boxes.find((b) => b.id === selectedId) ?? null;
  const change = (id: string, fn: (b: PictureBox) => PictureBox) => {
    leave.onChange();
    setBoxes((all) => all.map((b) => (b.id === id ? fn(b) : b)));
  };
  const onShrunk = useCallback((id: string, is: boolean) => {
    setShrunk((now) => {
      if (now.has(id) === is) return now;
      const next = new Set(now);
      if (is) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  const dishName = (b: PictureBox) => byId.get(b.itemId)?.name ?? t("pictureMenu.goneDish");
  const boxLabel = (b: PictureBox) => {
    const dish = dishName(b);
    if (b.kind === "note") return t("pictureMenu.boxNote", { text: b.text ?? "" });
    if (b.kind === "channel") return t("pictureMenu.boxHeader", { channel: channelName(b.channel ?? channel) });
    if (b.kind === "price")
      return b.channel ? t("pictureMenu.boxPriceFor", { dish, channel: channelName(b.channel) }) : t("pictureMenu.boxPrice", { dish });
    if (b.kind === "name") return t("pictureMenu.boxName", { dish });
    if (b.kind === "description") return t("pictureMenu.boxDescription", { dish });
    if (b.kind === "allergens") return t("pictureMenu.boxAllergens", { dish });
    return t("pictureMenu.boxSoldOut", { dish });
  };
  /** A box shows nothing for good when its dish is gone; a note and a header have no dish. */
  const isDead = (b: PictureBox) => !noDish(b.kind) && !byId.has(b.itemId);
  const dead = boxes.filter(isDead);

  const data: PictureMenuData = {
    menuName: name,
    currency,
    picture: menu.picture ? { id: menu.picture.imageId, width: menu.picture.width, height: menu.picture.height } : null,
    bars: COLOUR.test(bars) ? bars : "#000000",
    soldOut,
    priceFormat: price,
    channel,
    boxes,
    // A box without its own kind of price shows the menu's, as chosen here (also before it is saved).
    dishes: Object.fromEntries(dishes.map((d) => [d.id, d.prices ? { ...d, priceCents: d.prices[channel] ?? null } : d])),
    fontStacks: Object.fromEntries(fonts.map((f) => [f.id, stackOf(f)])),
    ownFonts: fonts.filter((f) => f.added).map((f) => f.id),
  };

  function add(kind: PictureBox["kind"], own: Channel | null = null) {
    setNote(null);
    // The first dish that has no box of this kind yet, in the style of the box last worked on.
    const taken = new Set(boxes.filter((b) => b.kind === kind).map((b) => b.itemId));
    const dish = dishes.find((d) => !taken.has(d.id)) ?? dishes[0];
    if (!dish && !noDish(kind)) return;
    const like = selected ?? boxes[boxes.length - 1];
    const w = like?.w ?? (kind === "price" || kind === "soldout" ? 0.12 : 0.3);
    const h = like?.h ?? 0.06;
    // A price for each kind that is ticked, side by side around the middle; otherwise one box.
    const each: (Channel | null)[] =
      kind === "price" && own === null && kinds.length
        ? inOrder(kinds)
        : [kind === "channel" ? own : kind === "price" && like?.kind === "price" ? (like.channel ?? null) : null];
    const between = 0.01;
    const total = each.length * w + (each.length - 1) * between;
    // Where a new box starts, so it never lands on another: a price goes to the right of its dish's name, anything else under the lowest box.
    const nameOfDish = !noDish(kind) && kind === "price" ? boxes.find((b) => b.itemId === dish!.id && b.kind === "name") : undefined;
    const lowest = boxes.reduce((m, b) => Math.max(m, b.y + b.h), 0);
    let startX = (1 - total) / 2;
    let startY = (1 - h) / 2;
    if (nameOfDish) {
      startX = nameOfDish.x + nameOfDish.w + 0.02;
      startY = nameOfDish.y;
    } else if (boxes.length) {
      startX = kind === "price" ? 0.92 - total : 0.08;
      startY = lowest + 0.02 + h <= 1 ? lowest + 0.02 : 0.04;
    }
    const first = Math.min(Math.max(0, startX), Math.max(0, 1 - total));
    const made = each.map((its, i): PictureBox =>
      keepInside({
        id: newId(),
        kind,
        itemId: noDish(kind) ? "" : dish!.id,
        text: kind === "note" ? t("pictureMenu.noteStart") : "",
        // Without a kind ticked, a new price box shows the same kind of price as the price box it is made after.
        channel: its,
        icon: false,
        x: first + i * (w + between),
        y: startY,
        w,
        h,
        font: like?.font ?? null,
        size: like?.size ?? 0.04,
        color: like?.color ?? "#1b1b1b",
        bold: like?.bold ?? false,
        align: like?.align ?? (kind === "price" || kind === "channel" ? "right" : "left"),
        patch: like?.patch ?? null,
      }),
    );
    leave.onChange();
    setBoxes((all) => [...all, ...made]);
    setSelectedId(made[0]!.id);
  }
  function below() {
    if (!selected) return;
    const made = sameBelow(selected, dishes, newId());
    if (made === "noDish") return setNote(t("pictureMenu.sameBelowNoDish"));
    if (made === "noRoom") return setNote(t("pictureMenu.sameBelowNoRoom"));
    setNote(null);
    leave.onChange();
    setBoxes((all) => [...all, made]);
    setSelectedId(made.id);
  }
  function column() {
    if (!selected) return;
    const left = dishesAfter(dishes, selected.itemId);
    const typed = rows.trim() === "" ? left : Number(rows);
    if (!Number.isInteger(typed) || typed < 1)
      return setNote(left === 0 ? t("pictureMenu.sameBelowNoDish") : t("pictureMenu.columnHowMany"));
    const made = columnBelow(selected, dishes, typed, gap, newId);
    if (made.boxes.length === 0)
      return setNote(made.stopped === "noRoom" ? t("pictureMenu.sameBelowNoRoom") : t("pictureMenu.sameBelowNoDish"));
    setNote(
      made.stopped === "noRoom"
        ? t("pictureMenu.columnNoRoom", { count: made.boxes.length })
        : made.stopped === "noDish" && rows.trim() !== ""
          ? t("pictureMenu.columnNoDish", { count: made.boxes.length })
          : t("pictureMenu.columnMade", { count: made.boxes.length }),
    );
    leave.onChange();
    setBoxes((all) => [...all, ...made.boxes]);
    setSelectedId(made.boxes[made.boxes.length - 1]!.id);
  }
  /** The click that follows "Pick from the picture": the colour at that spot goes where it was asked for. */
  function pick(e: MouseEvent<HTMLElement>) {
    const room = e.currentTarget.getBoundingClientRect();
    const target = picking;
    setPicking(null);
    if (!pixels || !target || room.width === 0 || room.height === 0) return;
    const hex = pixelAt(pixels, (e.clientX - room.left) / room.width, (e.clientY - room.top) / room.height);
    leave.onChange();
    if (target === "bars") setBars(hex);
    else if (selected) change(selected.id, (b) => ({ ...b, [target]: hex }));
  }
  function removeBox(id = selected?.id) {
    if (!id) return;
    leave.onChange();
    setBoxes((all) => all.filter((b) => b.id !== id));
    setSelectedId(null);
  }

  function down(e: PointerEvent<HTMLElement>, box: PictureBox, mode: "move" | "size") {
    e.stopPropagation();
    setSelectedId(box.id);
    drag.current = { id: box.id, mode, startX: e.clientX, startY: e.clientY, box };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    const room = stage.current?.getBoundingClientRect();
    if (!d || !room || room.width === 0 || room.height === 0) return;
    const dx = (e.clientX - d.startX) / room.width;
    const dy = (e.clientY - d.startY) / room.height;
    leave.onChange();
    setBoxes((all) =>
      all.map((b) => (b.id !== d.id ? b : d.mode === "move" ? snapped(moved(d.box, dx, dy), all, guides) : sized(d.box, dx, dy))),
    );
  }
  const up = () => void (drag.current = null);

  const moveGuide = (way: keyof Guides, at: number, to: number) =>
    setGuides((g) => ({ ...g, [way]: g[way].map((v, i) => (i === at ? guideAt(to) : v)) }));
  const removeGuide = (way: keyof Guides, at: number) => setGuides((g) => ({ ...g, [way]: g[way].filter((_, i) => i !== at) }));
  function guideDown(e: PointerEvent<HTMLElement>, way: keyof Guides, at: number) {
    e.stopPropagation();
    guideDrag.current = { way, at };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function guideMove(e: PointerEvent<HTMLElement>) {
    const d = guideDrag.current;
    const room = stage.current?.getBoundingClientRect();
    if (!d || !room || room.width === 0 || room.height === 0) return;
    // A line down follows the pointer from left to right, a line across from top to bottom.
    moveGuide(d.way, d.at, d.way === "down" ? (e.clientX - room.left) / room.width : (e.clientY - room.top) / room.height);
  }
  const guideUp = () => void (guideDrag.current = null);
  function guideKeys(e: KeyboardEvent<HTMLElement>, way: keyof Guides, at: number) {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const by: Record<string, number> = way === "down" ? { ArrowLeft: -step, ArrowRight: step } : { ArrowUp: -step, ArrowDown: step };
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      return removeGuide(way, at);
    }
    const d = by[e.key];
    if (d === undefined) return;
    e.preventDefault();
    moveGuide(way, at, guides[way][at]! + d);
  }
  const percent = (v: number) => String(Math.round(v * 1000) / 10);
  const guideButton = (way: keyof Guides, v: number, at: number) => (
    <button
      key={`${way}-${at}`}
      type="button"
      className={`pe-guide pe-guide--${way}`}
      aria-label={t(way === "down" ? "pictureMenu.guideDown" : "pictureMenu.guideAcross", { at: percent(v) })}
      style={way === "down" ? { left: `${v * 100}%` } : { top: `${v * 100}%` }}
      onKeyDown={(e) => guideKeys(e, way, at)}
      onDoubleClick={() => removeGuide(way, at)}
      onPointerDown={(e) => guideDown(e, way, at)}
      onPointerMove={guideMove}
      onPointerUp={guideUp}
      onPointerCancel={guideUp}
    />
  );
  function keys(e: KeyboardEvent<HTMLElement>, box: PictureBox) {
    const step = e.shiftKey ? BIG_STEP : STEP;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      return removeBox(box.id);
    }
    const d = by[e.key];
    if (!d) return;
    e.preventDefault();
    change(box.id, (b) => moved(b, d[0], d[1]));
  }

  async function upload(chosen: File, page: number) {
    setError(null);
    setUploading(true);
    try {
      const sent = await sendPicture(menu.id, chosen, page);
      // Only the picture changed on the server; what is being typed here stays.
      setMenu((m) => ({ ...m, picture: sent.menu.picture }));
      setPages(sent.pages > 1 ? { file: chosen, count: sent.pages, page } : null);
      setNote(t("pictureMenu.replaced"));
    } catch (err) {
      setError({ field: null, message: errorText(err) });
    } finally {
      setUploading(false);
    }
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api(`/kitchen/menus/${menu.id}`, { method: "PUT", body: { name, channel, layout: { bars, soldOut, price, boxes } } });
      onDone(t("pictureMenu.saved", { name }));
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : null, message: errorText(err) });
    } finally {
      setSaving(false);
    }
  }
  /** Shows a layout in the editor; nothing is saved by it. */
  function show(layout: PictureLayout) {
    setBars(layout.bars);
    setSoldOut(layout.soldOut);
    setPrice(layout.price ?? "symbol");
    setPicking(null);
    setBoxes(layout.boxes);
    setSelectedId(null);
  }
  function discard() {
    setName(menu.name);
    setChannel(menu.channel);
    show(menu.layout);
    setError(null);
    setNote(null);
  }
  /** The layout from before the last save comes back, on the server at once: the two change places, so this can be done again to undo it. */
  async function putBack() {
    setError(null);
    try {
      const back = (await api<{ menu: PictureMenu }>(`/kitchen/menus/${menu.id}/layout-back`, { method: "POST" })).menu;
      setMenu(back);
      setChannel(back.channel);
      show(back.layout);
      setNote(t("pictureMenu.putBackDone"));
    } catch (err) {
      setError({ field: null, message: errorText(err) });
    }
  }
  /** A layout file is read by the server for this business and shown here; it is saved only with Save. */
  async function loadLayout() {
    if (!layoutFile) return;
    setError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(await layoutFile.text());
    } catch {
      return setError({ field: null, message: t("pictureMenu.layoutNotAFile") });
    }
    try {
      const read = await api<{ layout: PictureLayout; byName: number; dropped: number }>(`/kitchen/menus/${menu.id}/layout-file`, {
        method: "POST",
        body: { file: parsed },
      });
      leave.onChange();
      show(read.layout);
      setNote(
        [
          t("pictureMenu.layoutLoaded", { count: read.layout.boxes.length }),
          read.byName ? t("pictureMenu.layoutByName", { count: read.byName }) : "",
          read.dropped ? t("pictureMenu.layoutDropped", { count: read.dropped }) : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    } catch (err) {
      setError({ field: null, message: errorText(err) });
    }
  }
  async function remove() {
    try {
      await api(`/kitchen/menus/${menu.id}`, { method: "DELETE" });
      onDone(t("pictureMenu.removed", { name: menu.name }));
    } catch (err) {
      setError({ field: null, message: errorText(err) });
      setRemoving(false);
    }
  }

  const bad = (field: string) => (error?.field === field ? error.message : null);
  const wanted = find.trim().toLowerCase();
  const dishOptions = (current: string) => [
    ...(byId.has(current) ? [] : [{ value: current, label: t("pictureMenu.dishGoneOption") }]),
    ...dishes
      .filter(
        (d) => d.id === current || !wanted || d.name.toLowerCase().includes(wanted) || (d.category ?? "").toLowerCase().includes(wanted),
      )
      .map((d) => ({ value: d.id, label: d.category ? t("pictureMenu.dishOption", { category: d.category, name: d.name }) : d.name })),
  ];
  const fontOptions = [
    { value: "", label: t("pictureMenu.fontDefault") },
    ...fonts.map((f) => ({ value: f.id, label: t("pictureMenu.fontOption", { name: f.name, mood: moodName(f.mood) }) })),
  ];
  const ghost = (b: PictureBox) =>
    b.kind === "note"
      ? t("pictureMenu.ghostNote")
      : b.kind === "channel"
        ? ""
        : !byId.has(b.itemId)
          ? t("pictureMenu.ghostGone")
          : b.kind === "price"
            ? t("pictureMenu.ghostNoPrice")
            : b.kind === "description"
              ? t("pictureMenu.ghostNoDescription")
              : b.kind === "allergens"
                ? t("pictureMenu.ghostNoAllergens")
                : t("pictureMenu.ghostSoldOut");
  /**
   * Another kind for the chosen box: a note or a header lets go of its dish, and a box that had none takes the first dish. Only a price
   * and a header keep their own kind of price, and only a header can be an icon.
   */
  const toKind = (b: PictureBox, kind: PictureBox["kind"]): PictureBox => {
    const own = kind === "price" || kind === "channel" ? (b.channel ?? null) : null;
    if (kind === "note") return { ...b, kind, itemId: "", text: b.text || t("pictureMenu.noteStart"), channel: null, icon: false };
    if (kind === "channel") return { ...b, kind, itemId: "", text: "", channel: own, icon: b.icon ?? false };
    return { ...b, kind, text: "", itemId: noDish(b.kind) ? (dishes[0]?.id ?? "") : b.itemId, channel: own, icon: false };
  };
  const unclear = new Set(boxes.filter((b) => hardToRead(b, pixels)).map((b) => b.id));
  const pickButton = (target: "color" | "patch" | "bars", label: string) =>
    pixels ? (
      <Actions>
        <Button variant="secondary" onClick={() => setPicking(picking === target ? null : target)}>
          {picking === target ? t("pictureMenu.pickStop") : label}
        </Button>
      </Actions>
    ) : null;

  return (
    <form onSubmit={save} noValidate {...leave}>
      {error && error.field !== "name" && error.field !== "bars" ? (
        <Notice tone="error" toast>
          {error.message}
        </Notice>
      ) : null}
      {note ? <Notice tone="info">{note}</Notice> : null}
      <TextField
        label={t("pictureMenu.name")}
        value={name}
        onChange={setName}
        hint={t("pictureMenu.nameHint")}
        error={bad("name")}
        required
      />
      <FilterChips
        label={t("pictureMenu.channel")}
        value={channel}
        onChange={(v) => {
          leave.onChange();
          setChannel(v);
        }}
        options={CHANNELS()}
      />
      <p className="fc-line__sub">{t("pictureMenu.channelHint")}</p>
      {dead.length ? <Notice tone="error">{t("pictureMenu.dead", { count: dead.length })}</Notice> : null}
      {menu.picture ? (
        <>
          <p className="fc-line__sub">{t("pictureMenu.stageHint")}</p>
          <div
            className="pe-frame"
            role="group"
            aria-label={t("pictureMenu.stage")}
            style={{ aspectRatio: `${menu.picture.width} / ${menu.picture.height}` }}
          >
            <PictureMenuView
              data={data}
              pictureSrc={pictureSrc}
              fontsBase="/screen/fonts/"
              ownFontsBase="/api/kitchen/menus/fonts/"
              fill="frame"
              ghostText={ghost}
              onShrunk={onShrunk}
              stageRef={stage}
            >
              {boxes.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  className="pe-handle"
                  aria-label={boxLabel(b)}
                  aria-pressed={b.id === selectedId}
                  style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
                  onClick={() => setSelectedId(b.id)}
                  onKeyDown={(e) => keys(e, b)}
                  onPointerDown={(e) => down(e, b, "move")}
                  onPointerMove={move}
                  onPointerUp={up}
                  onPointerCancel={up}
                >
                  {b.id === selectedId ? (
                    <span
                      className="pe-grip"
                      aria-hidden="true"
                      onPointerDown={(e) => down(e, b, "size")}
                      onPointerMove={move}
                      onPointerUp={up}
                      onPointerCancel={up}
                    />
                  ) : null}
                </button>
              ))}
              {guides.down.map((v, at) => guideButton("down", v, at))}
              {guides.across.map((v, at) => guideButton("across", v, at))}
              {picking ? <button type="button" className="pe-pick" aria-label={t("pictureMenu.pickHere")} onClick={pick} /> : null}
            </PictureMenuView>
          </div>
          {picking ? <Notice tone="info">{t("pictureMenu.pickHint")}</Notice> : null}
          <Actions>
            <Button variant="secondary" onClick={() => setGuides((g) => ({ ...g, down: [...g.down, 0.5].slice(0, 40) }))}>
              {t("pictureMenu.guideAddDown")}
            </Button>
            <Button variant="secondary" onClick={() => setGuides((g) => ({ ...g, across: [...g.across, 0.5].slice(0, 40) }))}>
              {t("pictureMenu.guideAddAcross")}
            </Button>
            {guides.down.length + guides.across.length ? (
              <Button variant="secondary" onClick={() => setGuides(() => ({ down: [], across: [] }))}>
                {t("pictureMenu.guideClear")}
              </Button>
            ) : null}
          </Actions>
          <p className="fc-line__sub">{t("pictureMenu.guideHint")}</p>
          <p className="fc-line__sub">{t("pictureMenu.shape", { width: menu.picture.width, height: menu.picture.height })}</p>
        </>
      ) : (
        <Notice tone="error">{t("pictureMenu.noPicture")}</Notice>
      )}
      {dishes.length === 0 ? <EmptyState>{t("pictureMenu.noDishes")}</EmptyState> : null}
      <ToggleChips label={t("pictureMenu.addKinds")} value={kinds} onChange={setKinds} options={CHANNELS()} />
      <p className="fc-line__sub">{t("pictureMenu.addKindsHint")}</p>
      <Actions>
        <Button variant="secondary" disabled={dishes.length === 0} onClick={() => add("price")}>
          {t("pictureMenu.addPrice")}
        </Button>
        <Button variant="secondary" disabled={dishes.length === 0} onClick={() => add("name")}>
          {t("pictureMenu.addName")}
        </Button>
        <Button variant="secondary" disabled={dishes.length === 0} onClick={() => add("soldout")}>
          {t("pictureMenu.addSoldOut")}
        </Button>
        <Button variant="secondary" disabled={dishes.length === 0} onClick={() => add("description")}>
          {t("pictureMenu.addDescription")}
        </Button>
        <Button variant="secondary" disabled={dishes.length === 0} onClick={() => add("allergens")}>
          {t("pictureMenu.addAllergens")}
        </Button>
        <Button variant="secondary" onClick={() => add("note")}>
          {t("pictureMenu.addNote")}
        </Button>
        <Button variant="secondary" onClick={() => add("channel", selected?.kind === "price" ? (selected.channel ?? null) : null)}>
          {t("pictureMenu.addHeader")}
        </Button>
      </Actions>

      {selected ? (
        <section aria-label={t("pictureMenu.selected")} className="pe-panel">
          <h3>{boxLabel(selected)}</h3>
          <Actions>
            <Button variant="secondary" onClick={() => removeBox()}>
              {t("pictureMenu.removeBox")}
            </Button>
          </Actions>
          {unclear.has(selected.id) ? (
            <Notice tone="error">{selected.patch ? t("pictureMenu.unclearPatch") : t("pictureMenu.unclearPicture")}</Notice>
          ) : null}
          {selected.kind === "note" ? (
            <TextField
              label={t("pictureMenu.noteText")}
              value={selected.text ?? ""}
              onChange={(text) => change(selected.id, (b) => ({ ...b, text: text.slice(0, 200) }))}
              hint={t("pictureMenu.noteHint")}
              autoComplete="off"
            />
          ) : selected.kind === "channel" ? null : (
            <>
              <TextField label={t("pictureMenu.find")} value={find} onChange={setFind} type="search" autoComplete="off" />
              <SelectField
                label={t("pictureMenu.dish")}
                value={selected.itemId}
                onChange={(itemId) => change(selected.id, (b) => ({ ...b, itemId }))}
                options={dishOptions(selected.itemId)}
              />
            </>
          )}
          <FilterChips
            label={t("pictureMenu.shows")}
            value={selected.kind}
            onChange={(kind) => change(selected.id, (b) => toKind(b, kind))}
            options={[
              { value: "price", label: t("pictureMenu.kindPrice") },
              { value: "name", label: t("pictureMenu.kindName") },
              { value: "soldout", label: t("pictureMenu.kindSoldOut") },
              { value: "description", label: t("pictureMenu.kindDescription") },
              { value: "allergens", label: t("pictureMenu.kindAllergens") },
              { value: "note", label: t("pictureMenu.kindNote") },
              { value: "channel", label: t("pictureMenu.kindHeader") },
            ]}
          />
          {selected.kind === "price" || selected.kind === "channel" ? (
            <FilterChips
              label={selected.kind === "price" ? t("pictureMenu.priceFor") : t("pictureMenu.headerFor")}
              value={selected.channel ?? ""}
              onChange={(v) => change(selected.id, (b) => ({ ...b, channel: v === "" ? null : v }))}
              options={[{ value: "" as const, label: t("pictureMenu.priceForMenu", { channel: channelName(channel) }) }, ...CHANNELS()]}
            />
          ) : null}
          {selected.kind === "channel" ? (
            <FilterChips
              label={t("pictureMenu.headerAs")}
              value={selected.icon ? "icon" : "word"}
              onChange={(v) => change(selected.id, (b) => ({ ...b, icon: v === "icon" }))}
              options={[
                { value: "word", label: t("pictureMenu.headerWord") },
                { value: "icon", label: t("pictureMenu.headerIcon") },
              ]}
            />
          ) : null}
          <SelectField
            label={t("pictureMenu.font")}
            value={selected.font ?? ""}
            onChange={(v) => change(selected.id, (b) => ({ ...b, font: v || null }))}
            options={fontOptions}
          />
          <PercentField
            key={`size-${selected.id}`}
            label={t("pictureMenu.size")}
            value={selected.size}
            onChange={(size) => change(selected.id, (b) => ({ ...b, size: Math.min(0.5, Math.max(0.01, size)) }))}
          />
          <TextField
            label={t("pictureMenu.colour")}
            value={selected.color}
            onChange={(color) => change(selected.id, (b) => ({ ...b, color: color.trim() }))}
            hint={t("pictureMenu.colourHint")}
            autoComplete="off"
          />
          {pickButton("color", t("pictureMenu.pickColour"))}
          <TextField
            label={t("pictureMenu.patch")}
            value={selected.patch ?? ""}
            onChange={(v) => change(selected.id, (b) => ({ ...b, patch: v.trim() === "" ? null : v.trim() }))}
            hint={t("pictureMenu.patchHint")}
            autoComplete="off"
          />
          {pickButton("patch", t("pictureMenu.pickPatch"))}
          <FilterChips
            label={t("pictureMenu.bold")}
            value={selected.bold ? "on" : "off"}
            onChange={(v) => change(selected.id, (b) => ({ ...b, bold: v === "on" }))}
            options={[
              { value: "on", label: t("pictureMenu.on") },
              { value: "off", label: t("pictureMenu.off") },
            ]}
          />
          <FilterChips
            label={t("pictureMenu.align")}
            value={selected.align}
            onChange={(align) => change(selected.id, (b) => ({ ...b, align }))}
            options={[
              { value: "left", label: t("pictureMenu.alignLeft") },
              { value: "center", label: t("pictureMenu.alignCenter") },
              { value: "right", label: t("pictureMenu.alignRight") },
            ]}
          />
          <PercentField
            key={`x-${selected.id}`}
            label={t("pictureMenu.left")}
            value={selected.x}
            onChange={(x) => change(selected.id, (b) => keepInside({ ...b, x }))}
          />
          <PercentField
            key={`y-${selected.id}`}
            label={t("pictureMenu.top")}
            value={selected.y}
            onChange={(y) => change(selected.id, (b) => keepInside({ ...b, y }))}
          />
          <PercentField
            key={`w-${selected.id}`}
            label={t("pictureMenu.width")}
            value={selected.w}
            onChange={(w) => change(selected.id, (b) => keepInside({ ...b, w }))}
          />
          <PercentField
            key={`h-${selected.id}`}
            label={t("pictureMenu.height")}
            value={selected.h}
            onChange={(h) => change(selected.id, (b) => keepInside({ ...b, h }))}
          />
          {noDish(selected.kind) ? null : (
            <Actions>
              <Button variant="secondary" onClick={below}>
                {t("pictureMenu.sameBelow")}
              </Button>
            </Actions>
          )}
          {noDish(selected.kind) ? null : (
            <>
              <h4>{t("pictureMenu.columnTitle")}</h4>
              <p className="fc-line__sub">{t("pictureMenu.columnIntro", { count: dishesAfter(dishes, selected.itemId) })}</p>
              <TextField
                label={t("pictureMenu.columnRows")}
                value={rows}
                onChange={setRows}
                inputMode="numeric"
                autoComplete="off"
                hint={t("pictureMenu.columnRowsHint")}
              />
              <PercentField
                key={`gap-${selected.id}`}
                label={t("pictureMenu.columnGap")}
                value={gap}
                onChange={(v) => setGap(Math.min(0.5, Math.max(0, v)))}
              />
              <Actions>
                <Button variant="secondary" onClick={column}>
                  {t("pictureMenu.columnFill")}
                </Button>
              </Actions>
            </>
          )}
        </section>
      ) : null}

      <section aria-label={t("pictureMenu.boxesTitle")}>
        <h3>{t("pictureMenu.boxesTitle")}</h3>
        {boxes.length === 0 ? <p className="fc-line__sub">{t("pictureMenu.noBoxes")}</p> : null}
        <ul className="pe-list">
          {boxes.map((b) => {
            const label = boxLabel(b);
            const words = isDead(b)
              ? t("pictureMenu.markGone", { label })
              : unclear.has(b.id)
                ? t("pictureMenu.markUnclear", { label })
                : shrunk.has(b.id)
                  ? t("pictureMenu.markShrunk", { label })
                  : label;
            return (
              <li key={b.id}>
                <button type="button" className="fc-chip" aria-pressed={b.id === selectedId} onClick={() => setSelectedId(b.id)}>
                  {words}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <FilterChips
        label={t("pictureMenu.soldOutShows")}
        value={soldOut}
        onChange={(v) => {
          leave.onChange();
          setSoldOut(v);
        }}
        options={[
          { value: "words", label: t("pictureMenu.soldOutWords") },
          { value: "nothing", label: t("pictureMenu.soldOutNothing") },
        ]}
      />
      <FilterChips
        label={t("pictureMenu.priceFormat")}
        value={price}
        onChange={(v) => {
          leave.onChange();
          setPrice(v);
        }}
        options={(["symbol", "plain", "short"] as const).map((f) => ({
          value: f,
          label: t("pictureMenu.priceExample", { whole: priceText(1200, currency, f), part: priceText(1250, currency, f) }),
        }))}
      />
      <TextField
        label={t("pictureMenu.bars")}
        value={bars}
        onChange={(v) => setBars(v.trim())}
        hint={t("pictureMenu.barsHint")}
        error={bad("bars")}
        autoComplete="off"
      />
      {pickButton("bars", t("pictureMenu.pickBars"))}

      <section aria-label={t("pictureMenu.replaceTitle")}>
        <h3>{t("pictureMenu.replaceTitle")}</h3>
        <p className="fc-line__sub">{t("pictureMenu.replaceIntro")}</p>
        {pages ? (
          <>
            <p className="fc-line__sub">{t("pictureMenu.pagesNote", { count: pages.count, page: pages.page })}</p>
            <SelectField
              label={t("pictureMenu.page")}
              value={String(pages.page)}
              disabled={uploading}
              onChange={(v) => void upload(pages.file, Number(v))}
              options={Array.from({ length: pages.count }, (_, i) => ({
                value: String(i + 1),
                label: t("pictureMenu.pageOption", { n: i + 1 }),
              }))}
            />
          </>
        ) : null}
        <FileDrop id="picture-menu-replace" label={t("pictureMenu.replaceFile")} file={file} onFile={setFile} />
        <Actions>
          <Button variant="secondary" disabled={!file || uploading} onClick={() => file && void upload(file, 1)}>
            {uploading ? t("pictureMenu.making") : t("pictureMenu.replace")}
          </Button>
        </Actions>
      </section>

      <section aria-label={t("pictureMenu.layoutTitle")}>
        <h3>{t("pictureMenu.layoutTitle")}</h3>
        <p className="fc-line__sub">{t("pictureMenu.layoutIntro")}</p>
        <p>
          <a href={`/api/kitchen/menus/${menu.id}/layout-file`} download>
            {t("pictureMenu.layoutDownload")}
          </a>
        </p>
        <div className="fc-field">
          <label htmlFor="picture-menu-layout">{t("pictureMenu.layoutFile")}</label>
          <input
            id="picture-menu-layout"
            type="file"
            accept=".json,application/json"
            onChange={(e: ChangeEvent<HTMLInputElement>) => setLayoutFile(e.target.files?.[0] ?? null)}
          />
        </div>
        <Actions>
          <Button variant="secondary" disabled={!layoutFile} onClick={() => void loadLayout()}>
            {t("pictureMenu.layoutLoad")}
          </Button>
          {menu.canPutBack ? (
            <Button variant="secondary" onClick={() => void putBack()}>
              {t("pictureMenu.putBack")}
            </Button>
          ) : null}
        </Actions>
      </section>

      <Actions>
        <Button type="submit" disabled={saving}>
          {saving ? t("pictureMenu.saving") : t("pictureMenu.save")}
        </Button>
        <Button variant="secondary" onClick={discard}>
          {t("pictureMenu.discard")}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t("pictureMenu.back")}
        </Button>
        {removing ? (
          <Button variant="secondary" onClick={() => void remove()}>
            {t("pictureMenu.reallyRemove")}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => setRemoving(true)}>
            {t("pictureMenu.remove")}
          </Button>
        )}
      </Actions>
    </form>
  );
}
