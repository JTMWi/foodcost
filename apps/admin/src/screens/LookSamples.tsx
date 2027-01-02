import { useEffect, useRef, useState } from "react";
import {
  applyLook,
  FilterChips,
  kitchenLookOf,
  menuPlacesOf,
  textsOf,
  type KitchenLook,
  type Look,
  type MenuPlaces,
  type Mode,
  type SidebarFold,
} from "@foodcost/ui";
import en from "../locales/en/look.json";
import { MenuGrip, menusOrNull, movingWords, Slot, slotOf, type MenuName, type Moving } from "./look-move.tsx";

const t = textsOf("admin", en);

import { SAMPLE_PAGES, type SamplePage } from "./sample-pages.ts";

export type { SamplePage };
export type SampleWidth = "phone" | "tablet" | "desk" | "tv";
/** The standard look: what a business follows until it saves one, and what a new look starts from. */
export const STANDARD_LOOK: Look = {
  theme: "ticket",
  density: "comfortable",
  font: null,
  corners: null,
  band: null,
  button: null,
  kitchen: null,
  menus: null,
  sizes: null,
};
/** The width each sample is drawn at before it is shrunk to fit the box: a phone, a desk window with the sidebar at the left, a kitchen TV. */
const NATURAL_WIDTH: Record<SampleWidth, number> = { phone: 390, tablet: 820, desk: 1040, tv: 1280 };

/** What a sample page is drawn with: where the menus stand, the width, and the move in progress. */
export interface Sample {
  places: MenuPlaces;
  width: SampleWidth;
  moving: Moving;
}

/**
 * Whole sample pages in the look being made (the middle of the editor to come): a list page, a form page and a detail page,
 * built from the same fc-* classes as every screen, at phone or desk width, and a kitchen TV. Sample data only: nothing in it
 * can be used (the TV is `inert`; the pages have only grips to move their menus, `onMenus`), and the box is shrunk to fit its
 * column so a desk page shows whole.
 */
export function LookSamples({
  look,
  mode,
  onMenus,
  startPage,
}: {
  look: Look;
  mode: Mode;
  onMenus: (menus: MenuPlaces | null) => void;
  /** The sample page open first (the Templates gallery opens the one a template is drawn on). */
  startPage?: SamplePage;
}) {
  const [page, setPage] = useState<SamplePage>(startPage ?? "list");
  const [width, setWidth] = useState<SampleWidth>("phone");
  const [menu, setMenu] = useState<MenuName | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const places = menuPlacesOf(look);
  const moving: Moving = {
    menu,
    over,
    pick: (m) => {
      setMenu(m);
      setOver(null);
    },
    overSlot: setOver,
    drop: (key) => {
      const slot = slotOf(key);
      if (slot && slot.menu === menu) onMenus(menusOrNull({ ...places, [slot.menu]: slot.place }));
      setMenu(null);
      setOver(null);
    },
  };
  const sample: Sample = { places, width, moving };
  const pageNames = (): Record<SamplePage, string> => ({
    list: t("look.sampleList"),
    form: t("look.sampleForm"),
    detail: t("look.sampleDetail"),
    kitchen: t("look.sampleKitchenDisplay"),
  });
  // The kitchen display is a TV: one width, no sidebar, the business's choices for its orders.
  if (page === "kitchen") {
    return (
      <div className="bo-lookpage__samples">
        <PageChips page={page} onChange={setPage} names={pageNames()} />
        <Fitted look={look} mode={mode} width="tv">
          <KitchenPage kitchen={kitchenLookOf(look)} />
        </Fitted>
      </div>
    );
  }
  return (
    <div
      className="bo-lookpage__samples"
      onKeyDown={(e) => {
        if (e.key === "Escape" && menu) moving.drop(null);
      }}
    >
      <PageChips page={page} onChange={setPage} names={pageNames()} />
      <FilterChips<SampleWidth>
        label={t("look.sampleWidth")}
        value={width}
        onChange={setWidth}
        options={[
          { value: "phone", label: t("look.phone") },
          { value: "desk", label: t("look.desk") },
        ]}
      />
      <Fitted look={look} mode={mode} width={width} sample={sample}>
        {page === "list" ? <ListPage sample={sample} /> : page === "form" ? <FormPage /> : <DetailPage sample={sample} />}
      </Fitted>
      <p role="status" className="fc-line__sub">
        {menu ? movingWords()[menu] : ""}
      </p>
    </div>
  );
}

function PageChips({ page, onChange, names }: { page: SamplePage; onChange: (p: SamplePage) => void; names: Record<SamplePage, string> }) {
  return (
    <FilterChips<SamplePage>
      label={t("look.samplePage")}
      value={page}
      onChange={onChange}
      options={SAMPLE_PAGES.map((p) => ({ value: p, label: names[p] }))}
    />
  );
}

/**
 * Draws the page at its natural width and shrinks it to the box; the box takes the shrunk height so nothing below jumps.
 * With a `sample` the page has grips to move its menus; without one (the Templates gallery) it is a picture.
 */
export function Fitted({
  look,
  mode,
  width,
  sample,
  noSidebar,
  fold,
  live,
  menus,
  children,
}: {
  look: Look;
  mode: Mode;
  width: SampleWidth;
  /** The pages with grips; the TV and the gallery's pictures have none. */
  sample?: Sample;
  /** The page's own sidebar: left out for a screen that has none (a TV, a till, a guest's phone). */
  noSidebar?: boolean;
  /** How the sidebar folds at a desk, from the template being edited; left out = open. */
  fold?: SidebarFold;
  /** A page that can be used (the template editor's grips) without the menus' own grips. */
  live?: boolean;
  /** Where this page puts the menus itself (a template whose menus are free); left out or null = the look's places. */
  menus?: MenuPlaces | null;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (page.current) applyLook(page.current, menus ? { ...look, menus } : look, mode);
  }, [look, mode, menus]);
  useEffect(() => {
    const outer = box.current;
    const inner = page.current;
    if (!outer || !inner) return;
    const fit = () => {
      const natural = NATURAL_WIDTH[width];
      const scale = Math.min(1, outer.clientWidth / natural);
      // Through the CSSOM: the page allows no style attribute.
      inner.style.setProperty("width", `${natural}px`);
      inner.style.setProperty("transform", `scale(${scale})`);
      outer.style.setProperty("height", `${Math.ceil(inner.offsetHeight * scale)}px`);
    };
    fit();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    watch?.observe(outer);
    watch?.observe(inner);
    return () => watch?.disconnect();
  }, [width, look, mode, children]);
  return (
    <div ref={box} className="bo-lookpage__fit" role={sample || live ? "group" : "img"} aria-label={t("look.preview")}>
      <div
        ref={page}
        inert={sample || live ? undefined : true}
        className={
          width === "desk"
            ? "fc-screen bo-sample bo-sample--desk"
            : width === "tv"
              ? "fc-screen bo-sample bo-sample--tv"
              : "fc-screen bo-sample"
        }
        data-fc-theme={look.theme}
        data-fc-mode={mode}
        data-fc-density={look.density}
        data-fc-sidebar-fold={fold && fold !== "open" ? fold : undefined}
      >
        {children}
        {width === "tv" || noSidebar ? null : (
          <nav className="fc-sidebar">
            {/* On a phone the sidebar is always the bottom bar: only the desk sample lets it move. */}
            {sample && width === "desk" ? <MenuGrip menu="sidebar" moving={sample.moving} /> : null}
            <a>{t("look.sampleNavHome")}</a>
            <a aria-current="page">{t("look.sampleNavKitchen")}</a>
            <a>{t("look.sampleNavStock")}</a>
            <a>{t("look.sampleNavAdmin")}</a>
          </nav>
        )}
        {sample && width === "desk" ? (
          <>
            <Slot menu="sidebar" place="left" kind="side-left" sample={sample} />
            <Slot menu="sidebar" place="bottom" kind="side-bottom" sample={sample} />
          </>
        ) : null}
      </div>
    </div>
  );
}

/** The tab menu with its grip, and the slots for its other place and for the action menu's place under the band. */
export function Tabs({ sample }: { sample?: Sample }) {
  return (
    <>
      <Slot menu="tabMenu" place="band" kind="band" sample={sample} />
      <nav className="fc-tab-menu">
        {sample ? <MenuGrip menu="tabMenu" moving={sample.moving} /> : null}
        <a aria-current="page">{t("look.sampleTabIngredients")}</a>
        <a>{t("look.sampleTabRecipes")}</a>
        <a>{t("look.sampleTabMenu")}</a>
      </nav>
      <Slot menu="tabMenu" place="row" kind="row" sample={sample} />
      <Slot menu="actionMenu" place="top" kind="top" sample={sample} />
    </>
  );
}

/** The page's action menu with its grip, and the slot for its place at the bottom (after the page's body). */
export function ActionMenu({ sample, children }: { sample?: Sample; children: React.ReactNode }) {
  return (
    <div className="fc-header__action-menu">
      {sample ? <MenuGrip menu="actionMenu" moving={sample.moving} /> : null}
      {children}
    </div>
  );
}

export function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="fc-field">
      <label>{label}</label>
      <input type="text" readOnly value={value} tabIndex={-1} />
      {hint ? <span className="fc-field__hint">{hint}</span> : null}
    </div>
  );
}

export function Row({ label, sub, value, status }: { label: string; sub?: string; value: string; status?: "good" | "bad" | "attention" }) {
  return (
    <div className="fc-line">
      {status ? <span className={`fc-mark fc-mark--${status}`} aria-hidden="true" /> : null}
      <span className="fc-line__label">
        {label}
        {sub ? <span className="fc-line__sub">{sub}</span> : null}
      </span>
      <span className="fc-line__leader" aria-hidden="true" />
      <span className="fc-line__value">{value}</span>
    </div>
  );
}

/** A list page: title, tab menu, the main button in the action menu, search, filter chips and rows. */
export function ListPage({ sample }: { sample?: Sample }) {
  return (
    <>
      <header className="fc-header fc-header--action-menu">
        <div className="fc-header__kicker">{t("look.sampleKitchen")}</div>
        <h1 className="fc-header__title">{t("look.sampleTabIngredients")}</h1>
      </header>
      <Tabs sample={sample} />
      <ActionMenu sample={sample}>
        <span className="fc-button">{t("look.sampleAdd")}</span>
      </ActionMenu>
      <main className="fc-body">
        <Field label={t("look.sampleSearch")} value="" />
        <div className="fc-chips">
          <span className="fc-chip" aria-pressed="true">
            {t("look.previewAll")}
          </span>
          <span className="fc-chip">{t("look.previewFood")}</span>
          <span className="fc-chip">{t("look.previewNonfood")}</span>
        </div>
        <Row label={t("look.sampleRow1")} sub={t("look.sampleRow1Sub")} value="€2.40" status="good" />
        <Row label={t("look.sampleRow2")} sub={t("look.sampleRow2Sub")} value="€1.85" status="good" />
        <Row label={t("look.sampleRow3")} sub={t("look.sampleRow3Sub")} value="€12.90" status="attention" />
        <Row label={t("look.sampleRow4")} sub={t("look.sampleRow4Sub")} value="€4.10" status="bad" />
        <Row label={t("look.sampleRow5")} sub={t("look.sampleRow5Sub")} value="€0.95" status="good" />
      </main>
      <Slot menu="actionMenu" place="bottom" kind="bottom" sample={sample} />
    </>
  );
}

/** A form page: the way back, fields, a tick box and the buttons, Delete last. */
export function FormPage() {
  return (
    <>
      <header className="fc-header">
        <div className="fc-header__kicker">{t("look.sampleTabIngredients")}</div>
        <h1 className="fc-header__title">{t("look.previewFieldValue")}</h1>
      </header>
      <main className="fc-body">
        <a className="fc-backlink">{t("look.sampleTabIngredients")}</a>
        <Field label={t("look.previewField")} value={t("look.previewFieldValue")} />
        <div className="bo-sample__two">
          <Field label={t("look.samplePack")} value="5 kg" />
          <Field label={t("look.samplePrice")} value="€12.00" hint={t("look.samplePriceHint")} />
        </div>
        <Field label={t("look.sampleSupplier")} value={t("look.sampleSupplierValue")} />
        <label className="fc-check">
          <input type="checkbox" readOnly checked tabIndex={-1} />
          <span>{t("look.sampleTracked")}</span>
        </label>
        <div className="fc-actions">
          <span className="fc-button">{t("look.previewButton")}</span>
          <span className="fc-button fc-button--secondary">{t("look.previewSecondary")}</span>
          <span className="fc-button fc-button--secondary">{t("look.sampleDelete")}</span>
        </div>
      </main>
    </>
  );
}

/** A detail page: a figure, the lines that make it, a total and an empty state with the button that fills it. */
export function DetailPage({ sample }: { sample?: Sample }) {
  return (
    <>
      <header className="fc-header fc-header--action-menu">
        <div className="fc-header__kicker">{t("look.previewKicker")}</div>
        <h1 className="fc-header__title">{t("look.previewTitle")}</h1>
      </header>
      <Tabs sample={sample} />
      <ActionMenu sample={sample}>
        <span className="fc-button">{t("look.sampleEdit")}</span>
        <span className="fc-button fc-button--secondary">{t("look.sampleCook")}</span>
      </ActionMenu>
      <main className="fc-body">
        <div className="fc-figure">
          <div className="fc-figure__value">€1.62</div>
          <div className="fc-figure__caption">{t("look.sampleFigure")}</div>
        </div>
        <Row label={t("look.previewLine1")} value="€3.24" status="good" />
        <Row label={t("look.previewLine2")} value="€1.36" status="good" />
        <Row label={t("look.previewLine3")} value="€1.18" status="bad" />
        <div className="fc-line fc-line--total">
          <span className="fc-line__label">{t("look.sampleTotal")}</span>
          <span className="fc-line__leader" aria-hidden="true" />
          <span className="fc-line__value">€6.48</span>
        </div>
        <div className="fc-empty">
          <p>{t("look.sampleNoPhoto")}</p>
          <span className="fc-button fc-button--secondary">{t("look.sampleAddPhoto")}</span>
        </div>
      </main>
      <Slot menu="actionMenu" place="bottom" kind="bottom" sample={sample} />
    </>
  );
}

interface SampleOrder {
  label: string;
  age: number;
  late?: boolean;
  status: "new" | "cooking" | "ready";
  /** Each dish, with an add-on or a note on the second line of the pair. */
  dishes: [string, string?][];
  guests?: number;
  kind?: "dineIn" | "takeout";
  note?: string;
  /** Whether the card says when it was accepted too (a new order was not). */
  accepted?: boolean;
  /** The line with what the other stations make for the same course. */
  others?: boolean;
}

/**
 * A kitchen display with four open orders, drawn the way the look says: cards or rows, how many across, what comes first, the
 * text size and which details a card shows. A sketch in the back office's own classes (the display's style sheet is not loaded here); the real display follows
 * the same choices through `ticketsClass` and `ticketClass`.
 */
export function KitchenPage({ kitchen }: { kitchen: KitchenLook }) {
  const orders = (): SampleOrder[] => [
    {
      label: t("look.kdsTable", { n: 4 }),
      age: 2,
      status: "new",
      dishes: [[t("look.kdsDish1")], [t("look.kdsDish2"), t("look.kdsSampleAddon")]],
      guests: 2,
      kind: "dineIn",
    },
    {
      label: t("look.kdsTable", { n: 7 }),
      age: 9,
      status: "cooking",
      dishes: [[t("look.kdsDish3")], [t("look.kdsDish1")], [t("look.kdsDish4")]],
      guests: 4,
      kind: "dineIn",
      note: t("look.kdsSampleNote"),
      accepted: true,
      others: true,
    },
    {
      label: t("look.kdsTakeaway"),
      age: 14,
      late: true,
      status: "cooking",
      dishes: [[t("look.kdsDish2")]],
      kind: "takeout",
      accepted: true,
    },
    {
      label: t("look.kdsTable", { n: 2 }),
      age: 5,
      status: "ready",
      dishes: [[t("look.kdsDish4")], [t("look.kdsDish3")]],
      guests: 3,
      kind: "dineIn",
      accepted: true,
    },
  ];
  const statusName = (s: SampleOrder["status"]) =>
    s === "new" ? t("look.kdsNew") : s === "cooking" ? t("look.kdsCooking") : t("look.kdsReady");
  const grid = [
    "bo-kds__orders",
    kitchen.layout === "list" ? "bo-kds__orders--list" : "",
    kitchen.layout === "cards" && kitchen.columns ? `bo-kds__orders--cols-${kitchen.columns}` : "",
    kitchen.text === "normal" ? "" : `bo-kds__orders--text-${kitchen.text}`,
  ]
    .filter(Boolean)
    .join(" ");
  const card = (o: SampleOrder) =>
    [
      "bo-kds__order",
      `bo-kds__order--first-${kitchen.first}`,
      o.status === "new" ? "bo-kds__order--new" : "",
      ...kitchen.hide.map((part) => `bo-kds__order--hide-${part}`),
    ]
      .filter(Boolean)
      .join(" ");
  // The sample's clock: the order was booked its age ago, and accepted a minute later.
  const clock = (minutesAgo: number) => `${11 + Math.floor((40 - minutesAgo) / 60)}:${String((40 - minutesAgo) % 60).padStart(2, "0")}`;
  return (
    <main className="bo-kds">
      <header className="bo-kds__head">
        <strong>{t("look.kdsTitle")}</strong>
        <span className="fc-chips">
          <span className="fc-chip" aria-pressed="true">
            {t("look.previewAll")} 4
          </span>
          <span className="fc-chip">{t("look.kdsNew")} 1</span>
          <span className="fc-chip">{t("look.kdsCooking")} 2</span>
          <span className="fc-chip">{t("look.kdsReady")} 1</span>
        </span>
      </header>
      <div className={grid}>
        {orders().map((o) => (
          <article key={o.label} className={card(o)}>
            <div className="bo-kds__top">
              <h3>{o.label}</h3>
              {o.guests ? <span className="bo-kds__guests">{t("look.kdsSampleGuests", { count: o.guests })}</span> : null}
              <span className={o.late ? "bo-kds__age bo-kds__age--late" : "bo-kds__age"}>{t("look.kdsMinutes", { count: o.age })}</span>
            </div>
            <p className="bo-kds__chips">
              <span className={`bo-kds__status bo-kds__status--${o.status}`}>{statusName(o.status)}</span>
              {o.kind ? (
                <span className={`bo-kds__status bo-kds__kind bo-kds__kind--${o.kind}`}>
                  {o.kind === "takeout" ? t("look.kdsSampleTakeout") : t("look.kdsSampleDineIn")}
                </span>
              ) : null}
            </p>
            <p className="bo-kds__times">
              {o.accepted
                ? t("look.kdsSampleTimes", { booked: clock(o.age), accepted: clock(o.age - 1) })
                : t("look.kdsSampleBooked", { booked: clock(o.age) })}
            </p>
            {o.note ? <p className="bo-kds__note">{o.note}</p> : null}
            <ul className="bo-kds__dishes">
              {o.dishes.map(([d, extra]) => (
                <li key={d}>
                  {d}
                  {extra ? <span className="bo-kds__extra"> · {extra}</span> : null}
                </li>
              ))}
            </ul>
            {o.others ? <p className="bo-kds__others">{t("look.kdsSampleOthers")}</p> : null}
            <p className="bo-kds__buttons">
              <span className="fc-button">{o.status === "new" ? t("look.kdsAccept") : t("look.kdsDone")}</span>
            </p>
          </article>
        ))}
      </div>
    </main>
  );
}
