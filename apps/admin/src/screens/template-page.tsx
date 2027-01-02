import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  BLOCK_SLOTS,
  SLOTS,
  BOARD_REGIONS,
  TILL_REGIONS,
  layPlaces,
  standardBoardPlaces,
  standardTillPlaces,
  textsOf,
  type AnyPlaces,
  type Arrangement,
  type BlockName,
  type GridWidth,
  type Places,
  type RegionName,
  type SlotName,
  type TemplatePage,
  type BoardPlaces,
  type BoardRegion,
  type TillPlaces,
  type TillRegion,
} from "@foodcost/ui";
import en from "../locales/en/templateEditor.json";
import look from "../locales/en/look.json";
import gallery from "../locales/en/templates.json";
import { ActionMenu, Field, Row, Tabs, type Sample } from "./LookSamples.tsx";
import { Grip } from "./look-move.tsx";
import { cellAt } from "./region-move.ts";

const t = textsOf("admin", en);
const tl = textsOf("admin", look);
const tg = textsOf("admin", gallery);

/*
 * A sample page drawn from a template's arrangement (plan "Framework for making templates", second step): the band, the menus
 * as the Look page draws them, then each slot with its blocks in order. In the editor every block has a grip and, while one is
 * picked up, every slot it may go to is a dashed target with a button. Without `editing` it is a picture (the gallery).
 */

/** A list of labels is a function, so the words are read when the screen is drawn. */
export const blockNames = (): Record<BlockName, string> => ({
  content: t("templateEditor.blockContent"),
  search: t("templateEditor.blockSearch"),
  filterRow: t("templateEditor.blockFilterRow"),
  figuresStrip: t("templateEditor.blockFiguresStrip"),
  helpLine: t("templateEditor.blockHelpLine"),
  actionRow: t("templateEditor.blockActionRow"),
});
/** The regions of every kind: the four slots of the pages and the three regions of the till's order screen. */
export const slotNames = (): Record<RegionName, string> => ({
  filters: t("templateEditor.slotFilters"),
  body: t("templateEditor.slotBody"),
  sidePanel: t("templateEditor.slotSidePanel"),
  foot: t("templateEditor.slotFoot"),
  products: t("templateEditor.regionProducts"),
  ticket: t("templateEditor.regionTicket"),
  pay: t("templateEditor.regionPay"),
  received: t("templateEditor.regionReceived"),
  preparing: t("templateEditor.regionPreparing"),
  ready: t("templateEditor.regionReady"),
});
export const pageNames = (): Record<TemplatePage, string> => ({
  list: t("templateEditor.pageList"),
  form: t("templateEditor.pageForm"),
  detail: t("templateEditor.pageDetail"),
  order: t("templateEditor.pageOrder"),
  board: t("templateEditor.pageBoard"),
});

/** A block being moved: which one, the slot under the pointer, and what the editor does with a pick-up or a drop. */
export interface BlockMoving {
  block: BlockName | null;
  over: SlotName | null;
  pick: (block: BlockName | null) => void;
  overSlot: (slot: SlotName | null) => void;
  /** Let go on a slot (appended there), or on none (only put down where it was). */
  drop: (slot: SlotName | null) => void;
}
/** A cell of the grid, counted from 1. */
export interface Cell {
  col: number;
  row: number;
}
/**
 * The regions moved and resized on the coarse grid (fourth step, second part). The editor keeps the places drawn (`places`: a
 * lifted copy while one is moved, else the width's saved ones, null = as always) and is told in cells what the pointer does.
 */
export interface RegionMoving {
  places: AnyPlaces | null;
  picked: RegionName | null;
  pick: (slot: RegionName | null) => void;
  /** The grip dragged over a cell: the region's top left corner would go there. */
  dragOver: (slot: RegionName, cell: Cell) => void;
  /** The grip let go on a cell, or nowhere (`null`: put down where it was). */
  dragEnd: (slot: RegionName, cell: Cell | null) => void;
  /** The corner handle dragged over a cell: the region's bottom right corner would go there. */
  sizeOver: (slot: RegionName, cell: Cell) => void;
  sizeEnd: (slot: RegionName, cell: Cell | null) => void;
  /** The arrow keys on the corner handle: one cell wider or narrower, taller or shorter. */
  sizeKey: (slot: RegionName, dSpan: number, dRows: number) => void;
}
export interface Editing {
  moving: BlockMoving;
  /** The menus' own grips: the Look page's `Sample`; none while the menus are locked. */
  sample?: Sample;
  /** The regions' grips and corner handles. */
  regions?: RegionMoving;
}

/** The slot under a point of the screen, if there is one. */
export function blockSlotAt(x: number, y: number): SlotName | null {
  if (typeof document.elementFromPoint !== "function") return null;
  const name = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-block-slot]")?.dataset.blockSlot;
  return (SLOTS as readonly string[]).includes(name ?? "") ? (name as SlotName) : null;
}

export function ArrangedPage({
  page,
  arrangement,
  width,
  editing,
}: {
  page: TemplatePage;
  arrangement: Arrangement;
  /** The grid width the page is drawn at (the device chosen in the editor, the gallery's width). */
  width: GridWidth;
  editing?: Editing;
}) {
  const sample = editing?.sample;
  const panel = arrangement.sidePanel.length > 0 || editing?.moving.block;
  if (page === "order") return <TillOrderPage arrangement={arrangement} width={width} editing={editing} />;
  if (page === "board") return <BoardPage arrangement={arrangement} width={width} editing={editing} />;
  const places = editing?.regions ? (editing.regions.places as Places | null) : (arrangement.places?.[width] ?? null);
  return (
    <>
      <header className={page === "form" ? "fc-header" : "fc-header fc-header--action-menu"}>
        <div className="fc-header__kicker">
          {page === "list" ? tl("look.sampleKitchen") : page === "form" ? tl("look.sampleTabIngredients") : tl("look.previewKicker")}
        </div>
        <h1 className="fc-header__title">
          {page === "list" ? tl("look.sampleTabIngredients") : page === "form" ? tl("look.previewFieldValue") : tl("look.previewTitle")}
        </h1>
      </header>
      {page === "form" ? null : (
        <>
          <Tabs sample={sample} />
          <ActionMenu sample={sample}>
            <span className="fc-button">{page === "list" ? tl("look.sampleAdd") : tl("look.sampleEdit")}</span>
            {page === "detail" ? <span className="fc-button fc-button--secondary">{tl("look.sampleCook")}</span> : null}
          </ActionMenu>
        </>
      )}
      {editing?.regions || places ? (
        <RegionGrid page={page} arrangement={arrangement} width={width} places={places} editing={editing} />
      ) : (
        <>
          <SlotView slot="filters" page={page} blocks={arrangement.filters} editing={editing} className="fc-arr__filters" />
          <div className={panel ? "fc-arr__main fc-arr__main--panel" : "fc-arr__main"}>
            <SlotView slot="body" page={page} blocks={arrangement.body} editing={editing} className="fc-body" as="main" />
            {panel ? (
              <SlotView
                slot="sidePanel"
                page={page}
                blocks={arrangement.sidePanel}
                editing={editing}
                className="fc-arr__panel"
                as="aside"
              />
            ) : null}
          </div>
          <SlotView slot="foot" page={page} blocks={arrangement.foot} editing={editing} className="fc-arr__foot" as="footer" />
        </>
      )}
    </>
  );
}

const REGION_TAG: Record<SlotName, "div" | "main" | "aside" | "footer"> = {
  filters: "div",
  body: "main",
  sidePanel: "aside",
  foot: "footer",
};
const REGION_CLASS: Record<SlotName, string> = {
  filters: "fc-arr__region fc-arr__filters",
  body: "fc-arr__region fc-body",
  sidePanel: "fc-arr__region fc-arr__panel",
  foot: "fc-arr__region fc-arr__foot",
};

/**
 * The four regions on the grid of a width, as the real page draws them (`Arranged`: one grid, the places as custom properties
 * through the CSSOM; without places the style sheet draws the old layout from the same four regions). In the editor every
 * region has a grip at its top left and a corner handle at its bottom right, and a region with no blocks is drawn as a dashed
 * box with its name, so it can still be moved; the editor draws this grid whether or not the width has places yet, so a grip
 * keeps its element (and the pointer) when the first drag gives the width its places.
 */
function RegionGrid({
  page,
  arrangement,
  width,
  places,
  editing,
}: {
  page: TemplatePage;
  arrangement: Arrangement;
  width: GridWidth;
  places: Places | null;
  editing?: Editing;
}) {
  const grid = useRef<HTMLDivElement>(null);
  const regions = useRef<Partial<Record<SlotName, HTMLElement | null>>>({});
  useLayoutEffect(() => layPlaces(grid.current, regions.current, width, places), [width, places]);
  const moving = editing?.regions;
  const slots = slotNames();
  const cell = (x: number, y: number) => cellAt(grid.current!, width, x, y);
  return (
    <div
      ref={grid}
      className={["fc-arr", places ? "fc-arr--placed" : "", moving ? "bo-regions" : "", moving?.picked ? "bo-regions--active" : ""]
        .filter(Boolean)
        .join(" ")}
      data-width={width}
    >
      {SLOTS.map((slot) => (
        <SlotView
          key={slot}
          slot={slot}
          page={page}
          blocks={arrangement[slot]}
          editing={editing}
          className={REGION_CLASS[slot]}
          as={REGION_TAG[slot]}
          always
          hold={(el) => {
            regions.current[slot] = el;
          }}
          tools={
            moving ? (
              <>
                <Grip
                  label={t("templateEditor.moveRegion", { region: slots[slot] })}
                  grip={`region:${slot}`}
                  moves={{
                    picked: moving.picked === slot,
                    pick: () => moving.pick(moving.picked === slot ? null : slot),
                    dragOver: (x, y) => moving.dragOver(slot, cell(x, y)),
                    dragEnd: (p) => moving.dragEnd(slot, p ? cell(p.x, p.y) : null),
                  }}
                />
                <CornerHandle slot={slot} label={t("templateEditor.resizeRegion", { region: slots[slot] })} moving={moving} cell={cell} />
              </>
            ) : null
          }
        />
      ))}
    </div>
  );
}

/**
 * The till's order screen (ADR 0050, sixth step): the product grid, the ticket and the pay buttons on the grid of a width, always from
 * places (the width's own, else the standard ones), since the till draws no other layout from a template. Neutral sample data in the
 * business's look; the till itself draws the same places with its own parts (`TillLayout.regions` in the till contract). In the
 * editor each region has the same grip and corner handle as a page's regions.
 */
function TillOrderPage({ arrangement, width, editing }: { arrangement: Arrangement; width: GridWidth; editing?: Editing }) {
  const grid = useRef<HTMLDivElement>(null);
  const regions = useRef<Partial<Record<TillRegion, HTMLElement | null>>>({});
  const moving = editing?.regions;
  const places: TillPlaces =
    (moving ? (moving.places as TillPlaces | null) : null) ?? arrangement.regions?.[width] ?? standardTillPlaces(width);
  useLayoutEffect(() => layPlaces(grid.current, regions.current, width, places, TILL_REGIONS, "products"), [width, places]);
  const names = slotNames();
  const cell = (x: number, y: number) => cellAt(grid.current!, width, x, y);
  const products = (): string[] => [
    tg("templates.menuDish4"),
    tg("templates.menuDish5"),
    tg("templates.menuDish6"),
    tg("templates.menuDish1"),
    tg("templates.menuDish2"),
    tg("templates.menuDish3"),
    tg("templates.tillDrink1"),
    tg("templates.tillDrink2"),
  ];
  const tools = (region: TillRegion) =>
    moving ? (
      <>
        <Grip
          label={t("templateEditor.moveRegion", { region: names[region] })}
          grip={`region:${region}`}
          moves={{
            picked: moving.picked === region,
            pick: () => moving.pick(moving.picked === region ? null : region),
            dragOver: (x, y) => moving.dragOver(region, cell(x, y)),
            dragEnd: (p) => moving.dragEnd(region, p ? cell(p.x, p.y) : null),
          }}
        />
        <CornerHandle slot={region} label={t("templateEditor.resizeRegion", { region: names[region] })} moving={moving} cell={cell} />
      </>
    ) : null;
  const regionClass = (region: TillRegion) => [`fc-arr__region bo-till__${region}`, moving ? "bo-region" : ""].filter(Boolean).join(" ");
  const hold = (region: TillRegion) => (el: HTMLElement | null) => {
    regions.current[region] = el;
  };
  return (
    <main
      ref={grid}
      className={["fc-arr fc-arr--placed bo-till", moving ? "bo-regions" : "", moving?.picked ? "bo-regions--active" : ""]
        .filter(Boolean)
        .join(" ")}
      data-width={width}
    >
      <section ref={hold("ticket")} className={regionClass("ticket")} data-region="ticket" aria-label={names.ticket}>
        {tools("ticket")}
        <h3>{tg("templates.tillTable", { n: 4 })}</h3>
        <Row label={`2 × ${tg("templates.menuDish4")}`} value="€37.00" />
        <Row label={`1 × ${tg("templates.menuDish2")}`} value="€8.00" />
        <Row label={`3 × ${tg("templates.tillDrink1")}`} value="€9.00" />
        <div className="fc-line fc-line--total">
          <span className="fc-line__label">{tg("templates.tillTotal")}</span>
          <span className="fc-line__leader" aria-hidden="true" />
          <span className="fc-line__value">€54.00</span>
        </div>
      </section>
      <section ref={hold("products")} className={regionClass("products")} data-region="products" aria-label={names.products}>
        {tools("products")}
        <div className="fc-chips">
          <span className="fc-chip" aria-pressed="true">
            {tg("templates.tillFood")}
          </span>
          <span className="fc-chip">{tg("templates.tillDrinks")}</span>
        </div>
        <div className="bo-till__grid">
          {products().map((p) => (
            <span key={p} className="bo-till__product">
              {p}
            </span>
          ))}
        </div>
      </section>
      <section ref={hold("pay")} className={regionClass("pay")} data-region="pay" aria-label={names.pay}>
        {tools("pay")}
        <span className="fc-button">{tg("templates.tillPay")}</span>
        <span className="fc-button fc-button--secondary">{tg("templates.tillKitchen")}</span>
        <span className="fc-button fc-button--secondary">{tg("templates.tillPark")}</span>
      </section>
    </main>
  );
}

/**
 * The wait time screen (ADR 0050, eighth step): Received, Being prepared and Ready for pickup on the grid of a width, always from
 * places (the width's own, else the standard ones). Sample orders in the business's look, a number or a first name and nothing else,
 * as the screen itself shows them; in the editor each column has the same grip and corner handle as any other region.
 */
function BoardPage({ arrangement, width, editing }: { arrangement: Arrangement; width: GridWidth; editing?: Editing }) {
  const grid = useRef<HTMLDivElement>(null);
  const columns = useRef<Partial<Record<BoardRegion, HTMLElement | null>>>({});
  const moving = editing?.regions;
  const places: BoardPlaces =
    (moving ? (moving.places as BoardPlaces | null) : null) ?? arrangement.columns?.[width] ?? standardBoardPlaces(width);
  useLayoutEffect(() => layPlaces(grid.current, columns.current, width, places, BOARD_REGIONS, "ready"), [width, places]);
  const names = slotNames();
  const cell = (x: number, y: number) => cellAt(grid.current!, width, x, y);
  const orders: Record<BoardRegion, string[]> = {
    received: [tg("templates.boardNumber", { n: 24 }), tg("templates.boardName1")],
    preparing: [tg("templates.boardName2"), tg("templates.boardNumber", { n: 21 }), tg("templates.boardNumber", { n: 22 })],
    ready: [tg("templates.boardName3"), tg("templates.boardNumber", { n: 19 })],
  };
  const tools = (region: BoardRegion) =>
    moving ? (
      <>
        <Grip
          label={t("templateEditor.moveRegion", { region: names[region] })}
          grip={`region:${region}`}
          moves={{
            picked: moving.picked === region,
            pick: () => moving.pick(moving.picked === region ? null : region),
            dragOver: (x, y) => moving.dragOver(region, cell(x, y)),
            dragEnd: (p) => moving.dragEnd(region, p ? cell(p.x, p.y) : null),
          }}
        />
        <CornerHandle slot={region} label={t("templateEditor.resizeRegion", { region: names[region] })} moving={moving} cell={cell} />
      </>
    ) : null;
  return (
    <main
      ref={grid}
      className={["fc-arr fc-arr--placed bo-board", moving ? "bo-regions" : "", moving?.picked ? "bo-regions--active" : ""]
        .filter(Boolean)
        .join(" ")}
      data-width={width}
    >
      {BOARD_REGIONS.map((region) => (
        <section
          key={region}
          ref={(el) => {
            columns.current[region] = el;
          }}
          className={[`fc-arr__region bo-board__column bo-board__${region}`, moving ? "bo-region" : ""].filter(Boolean).join(" ")}
          data-region={region}
          aria-label={names[region]}
        >
          {tools(region)}
          <h3>{names[region]}</h3>
          <ul className="bo-board__list">
            {orders[region].map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}

/** A pointer has to travel this far before it is a drag and not a shaky tap. */
const SLOP = 6;

/** The handle at a region's bottom right corner: dragged, the corner follows the pointer by whole cells; the arrow keys do the same. */
function CornerHandle({
  slot,
  label,
  moving,
  cell,
}: {
  slot: RegionName;
  label: string;
  moving: RegionMoving;
  cell: (x: number, y: number) => Cell;
}) {
  const down = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  return (
    <button
      type="button"
      className="bo-region__corner"
      aria-label={label}
      data-corner={slot}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        down.current = { x: e.clientX, y: e.clientY, dragging: false };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // An old browser without pointer capture still has the arrow keys.
        }
      }}
      onPointerMove={(e) => {
        const d = down.current;
        if (!d) return;
        if (!d.dragging) {
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < SLOP) return;
          d.dragging = true;
        }
        moving.sizeOver(slot, cell(e.clientX, e.clientY));
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (!d?.dragging) return;
        moving.sizeEnd(slot, cell(e.clientX, e.clientY));
      }}
      onPointerCancel={() => {
        const d = down.current;
        down.current = null;
        if (d?.dragging) moving.sizeEnd(slot, null);
      }}
      onKeyDown={(e) => {
        const d = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
        if (!d) return;
        e.preventDefault();
        e.stopPropagation();
        moving.sizeKey(slot, d[0]!, d[1]!);
      }}
    >
      <span aria-hidden="true">◢</span>
    </button>
  );
}

function SlotView({
  slot,
  page,
  blocks,
  editing,
  className,
  as: Tag = "div",
  always = false,
  hold,
  tools,
}: {
  slot: SlotName;
  page: TemplatePage;
  blocks: BlockName[];
  editing?: Editing;
  className: string;
  as?: "div" | "main" | "aside" | "footer";
  /** Drawn even with nothing in it (a region on the grid keeps its cell). */
  always?: boolean;
  hold?: (el: HTMLElement | null) => void;
  /** The region's own grip and corner handle, drawn first. */
  tools?: ReactNode;
}) {
  const moving = editing?.moving;
  const picked = moving?.block ?? null;
  const target = picked !== null && !blocks.includes(picked);
  const allowed = picked !== null && BLOCK_SLOTS[picked].includes(slot);
  if (blocks.length === 0 && !target && !always) return null;
  const names = blockNames();
  const empty = blocks.length === 0 && !target;
  return (
    <Tag
      ref={hold}
      className={tools ? (empty ? `${className} bo-region bo-region--empty` : `${className} bo-region`) : className}
      data-block-slot={editing ? slot : undefined}
      data-region={always ? slot : undefined}
      data-name={tools && empty ? slotNames()[slot] : undefined}
    >
      {tools}
      {blocks.map((b) => (
        <div key={b} className="fc-arr__block" data-block={b}>
          {moving ? (
            <Grip
              label={t("templateEditor.move", { block: names[b] })}
              grip={b}
              moves={{
                picked: picked === b,
                pick: () => moving.pick(picked === b ? null : b),
                dragOver: (x, y) => moving.overSlot(blockSlotAt(x, y)),
                dragEnd: (p) => moving.drop(p ? blockSlotAt(p.x, p.y) : null),
              }}
            />
          ) : null}
          <BlockView block={b} page={page} />
        </div>
      ))}
      {target && moving ? (
        <div
          className={
            moving.over === slot && allowed
              ? "bo-slot bo-slot--block bo-slot--over"
              : allowed
                ? "bo-slot bo-slot--block"
                : "bo-slot bo-slot--block bo-slot--no"
          }
          data-block-slot={slot}
        >
          {allowed ? (
            <button type="button" className="bo-slot__put" onClick={() => moving.drop(slot)}>
              {t("templateEditor.putIn")}
            </button>
          ) : (
            <span>{t("templateEditor.cannotGo", { block: names[picked!] })}</span>
          )}
        </div>
      ) : null}
    </Tag>
  );
}

/** One block, as sample data in the shared classes. */
function BlockView({ block, page }: { block: BlockName; page: TemplatePage }) {
  switch (block) {
    case "search":
      return <Field label={tl("look.sampleSearch")} value="" />;
    case "filterRow":
      return (
        <div className="fc-chips">
          <span className="fc-chip" aria-pressed="true">
            {tl("look.previewAll")}
          </span>
          <span className="fc-chip">{tl("look.previewFood")}</span>
          <span className="fc-chip">{tl("look.previewNonfood")}</span>
        </div>
      );
    case "figuresStrip":
      return (
        <div className="bo-arr__figures">
          <div className="fc-figure">
            <div className="fc-figure__value">31%</div>
            <div className="fc-figure__caption">{t("templateEditor.figureCost")}</div>
          </div>
          <div className="fc-figure">
            <div className="fc-figure__value">€4,180</div>
            <div className="fc-figure__caption">{t("templateEditor.figureStock")}</div>
          </div>
          <div className="fc-figure">
            <div className="fc-figure__value">3</div>
            <div className="fc-figure__caption">{t("templateEditor.figureOrders")}</div>
          </div>
        </div>
      );
    case "helpLine":
      return <p className="fc-line__sub">{t("templateEditor.helpText")}</p>;
    case "actionRow":
      return (
        <div className="fc-actions">
          <span className="fc-button fc-button--secondary">{t("templateEditor.actionExport")}</span>
          <span className="fc-button fc-button--secondary">{t("templateEditor.actionPrint")}</span>
        </div>
      );
    case "content":
      return <Content page={page} />;
  }
}

/** The page's own content: the rows of a list, the fields of a form, the lines of a detail page (the Look page's samples). */
function Content({ page }: { page: TemplatePage }) {
  if (page === "list") {
    return (
      <>
        <Row label={tl("look.sampleRow1")} sub={tl("look.sampleRow1Sub")} value="€2.40" status="good" />
        <Row label={tl("look.sampleRow2")} sub={tl("look.sampleRow2Sub")} value="€1.85" status="good" />
        <Row label={tl("look.sampleRow3")} sub={tl("look.sampleRow3Sub")} value="€12.90" status="attention" />
        <Row label={tl("look.sampleRow4")} sub={tl("look.sampleRow4Sub")} value="€4.10" status="bad" />
        <Row label={tl("look.sampleRow5")} sub={tl("look.sampleRow5Sub")} value="€0.95" status="good" />
      </>
    );
  }
  if (page === "form") {
    return (
      <>
        <a className="fc-backlink">{tl("look.sampleTabIngredients")}</a>
        <Field label={tl("look.previewField")} value={tl("look.previewFieldValue")} />
        <div className="bo-sample__two">
          <Field label={tl("look.samplePack")} value="5 kg" />
          <Field label={tl("look.samplePrice")} value="€12.00" hint={tl("look.samplePriceHint")} />
        </div>
        <Field label={tl("look.sampleSupplier")} value={tl("look.sampleSupplierValue")} />
        <label className="fc-check">
          <input type="checkbox" readOnly checked tabIndex={-1} />
          <span>{tl("look.sampleTracked")}</span>
        </label>
        <div className="fc-actions">
          <span className="fc-button">{tl("look.previewButton")}</span>
          <span className="fc-button fc-button--secondary">{tl("look.previewSecondary")}</span>
          <span className="fc-button fc-button--secondary">{tl("look.sampleDelete")}</span>
        </div>
      </>
    );
  }
  return (
    <>
      <Row label={tl("look.previewLine1")} value="€3.24" status="good" />
      <Row label={tl("look.previewLine2")} value="€1.36" status="good" />
      <Row label={tl("look.previewLine3")} value="€1.18" status="bad" />
      <div className="fc-line fc-line--total">
        <span className="fc-line__label">{tl("look.sampleTotal")}</span>
        <span className="fc-line__leader" aria-hidden="true" />
        <span className="fc-line__value">€6.48</span>
      </div>
      <div className="fc-empty">
        <p>{tl("look.sampleNoPhoto")}</p>
        <span className="fc-button fc-button--secondary">{tl("look.sampleAddPhoto")}</span>
      </div>
    </>
  );
}
