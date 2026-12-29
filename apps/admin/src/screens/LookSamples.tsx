import { useEffect, useRef, useState } from "react";
import { applyLook, FilterChips, textsOf, type Look, type Mode } from "@foodcost/ui";
import en from "../locales/en/look.json";

const t = textsOf("admin", en);

export type SamplePage = "list" | "form" | "detail";
export type SampleWidth = "phone" | "desk";
export const SAMPLE_PAGES: SamplePage[] = ["list", "form", "detail"];
/** The width each sample is drawn at before it is shrunk to fit the box: a phone, and a desk window with the sidebar at the left. */
const NATURAL_WIDTH: Record<SampleWidth, number> = { phone: 390, desk: 1040 };

/**
 * Whole sample pages in the look being made (the middle of the editor to come): a list page, a form page and a detail page,
 * built from the same fc-* classes as every screen, at phone or desk width. Sample data only; nothing in it can be used
 * (`inert`), and the box is shrunk to fit its column so a desk page shows whole.
 */
export function LookSamples({ look, mode }: { look: Look; mode: Mode }) {
  const [page, setPage] = useState<SamplePage>("list");
  const [width, setWidth] = useState<SampleWidth>("phone");
  const pageNames = (): Record<SamplePage, string> => ({
    list: t("look.sampleList"),
    form: t("look.sampleForm"),
    detail: t("look.sampleDetail"),
  });
  return (
    <div className="bo-lookpage__samples">
      <FilterChips<SamplePage>
        label={t("look.samplePage")}
        value={page}
        onChange={setPage}
        options={SAMPLE_PAGES.map((p) => ({ value: p, label: pageNames()[p] }))}
      />
      <FilterChips<SampleWidth>
        label={t("look.sampleWidth")}
        value={width}
        onChange={setWidth}
        options={[
          { value: "phone", label: t("look.phone") },
          { value: "desk", label: t("look.desk") },
        ]}
      />
      <Fitted look={look} mode={mode} width={width}>
        {page === "list" ? <ListPage /> : page === "form" ? <FormPage /> : <DetailPage />}
      </Fitted>
    </div>
  );
}

/** Draws the page at its natural width and shrinks it to the box; the box takes the shrunk height so nothing below jumps. */
function Fitted({ look, mode, width, children }: { look: Look; mode: Mode; width: SampleWidth; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (page.current) applyLook(page.current, look, mode);
  }, [look, mode]);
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
    <div ref={box} className="bo-lookpage__fit" role="img" aria-label={t("look.preview")}>
      <div
        ref={page}
        inert
        className={width === "desk" ? "fc-screen bo-sample bo-sample--desk" : "fc-screen bo-sample"}
        data-fc-theme={look.theme}
        data-fc-mode={mode}
        data-fc-density={look.density}
      >
        {children}
        <nav className="fc-sidebar">
          <a>{t("look.sampleNavHome")}</a>
          <a aria-current="page">{t("look.sampleNavKitchen")}</a>
          <a>{t("look.sampleNavStock")}</a>
          <a>{t("look.sampleNavAdmin")}</a>
        </nav>
      </div>
    </div>
  );
}

function Tabs() {
  return (
    <nav className="fc-tab-menu">
      <a aria-current="page">{t("look.sampleTabIngredients")}</a>
      <a>{t("look.sampleTabRecipes")}</a>
      <a>{t("look.sampleTabMenu")}</a>
    </nav>
  );
}

function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="fc-field">
      <label>{label}</label>
      <input type="text" readOnly value={value} tabIndex={-1} />
      {hint ? <span className="fc-field__hint">{hint}</span> : null}
    </div>
  );
}

function Row({ label, sub, value, status }: { label: string; sub?: string; value: string; status?: "good" | "bad" | "attention" }) {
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
function ListPage() {
  return (
    <>
      <header className="fc-header fc-header--action-menu">
        <div className="fc-header__kicker">{t("look.sampleKitchen")}</div>
        <h1 className="fc-header__title">{t("look.sampleTabIngredients")}</h1>
      </header>
      <Tabs />
      <div className="fc-header__action-menu">
        <span className="fc-button">{t("look.sampleAdd")}</span>
      </div>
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
    </>
  );
}

/** A form page: the way back, fields, a tick box and the buttons, Delete last. */
function FormPage() {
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
function DetailPage() {
  return (
    <>
      <header className="fc-header fc-header--action-menu">
        <div className="fc-header__kicker">{t("look.previewKicker")}</div>
        <h1 className="fc-header__title">{t("look.previewTitle")}</h1>
      </header>
      <Tabs />
      <div className="fc-header__action-menu">
        <span className="fc-button">{t("look.sampleEdit")}</span>
        <span className="fc-button fc-button--secondary">{t("look.sampleCook")}</span>
      </div>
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
    </>
  );
}
