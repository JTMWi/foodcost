import { BLOCK_SLOTS, SLOTS, textsOf, type Arrangement, type BlockName, type SlotName, type TemplatePage } from "@foodcost/ui";
import en from "../locales/en/templateEditor.json";
import look from "../locales/en/look.json";
import { ActionMenu, Field, Row, Tabs, type Sample } from "./LookSamples.tsx";
import { Grip } from "./look-move.tsx";

const t = textsOf("admin", en);
const tl = textsOf("admin", look);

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
export const slotNames = (): Record<SlotName, string> => ({
  filters: t("templateEditor.slotFilters"),
  body: t("templateEditor.slotBody"),
  sidePanel: t("templateEditor.slotSidePanel"),
  foot: t("templateEditor.slotFoot"),
});
export const pageNames = (): Record<TemplatePage, string> => ({
  list: t("templateEditor.pageList"),
  form: t("templateEditor.pageForm"),
  detail: t("templateEditor.pageDetail"),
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
export interface Editing {
  moving: BlockMoving;
  /** The menus' own grips: the Look page's `Sample`; none while the menus are locked. */
  sample?: Sample;
}

/** The slot under a point of the screen, if there is one. */
export function blockSlotAt(x: number, y: number): SlotName | null {
  if (typeof document.elementFromPoint !== "function") return null;
  const name = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-block-slot]")?.dataset.blockSlot;
  return (SLOTS as readonly string[]).includes(name ?? "") ? (name as SlotName) : null;
}

export function ArrangedPage({ page, arrangement, editing }: { page: TemplatePage; arrangement: Arrangement; editing?: Editing }) {
  const sample = editing?.sample;
  const panel = arrangement.sidePanel.length > 0 || editing?.moving.block;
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
      <SlotView slot="filters" page={page} blocks={arrangement.filters} editing={editing} className="fc-arr__filters" />
      <div className={panel ? "fc-arr__main fc-arr__main--panel" : "fc-arr__main"}>
        <SlotView slot="body" page={page} blocks={arrangement.body} editing={editing} className="fc-body" as="main" />
        {panel ? (
          <SlotView slot="sidePanel" page={page} blocks={arrangement.sidePanel} editing={editing} className="fc-arr__panel" as="aside" />
        ) : null}
      </div>
      <SlotView slot="foot" page={page} blocks={arrangement.foot} editing={editing} className="fc-arr__foot" as="footer" />
    </>
  );
}

function SlotView({
  slot,
  page,
  blocks,
  editing,
  className,
  as: Tag = "div",
}: {
  slot: SlotName;
  page: TemplatePage;
  blocks: BlockName[];
  editing?: Editing;
  className: string;
  as?: "div" | "main" | "aside" | "footer";
}) {
  const moving = editing?.moving;
  const picked = moving?.block ?? null;
  const target = picked !== null && !blocks.includes(picked);
  const allowed = picked !== null && BLOCK_SLOTS[picked].includes(slot);
  if (blocks.length === 0 && !target) return null;
  const names = blockNames();
  return (
    <Tag className={className} data-block-slot={editing ? slot : undefined}>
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
