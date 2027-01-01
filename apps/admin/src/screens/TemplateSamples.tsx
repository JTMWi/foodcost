import { kitchenLookOf, readyTemplate, textsOf, type Look, type Mode } from "@foodcost/ui";
import en from "../locales/en/templates.json";
import { DetailPage, Field, Fitted, FormPage, KitchenPage, ListPage, Row, type SamplePage } from "./LookSamples.tsx";
import { ArrangedPage } from "./template-page.tsx";

const t = textsOf("admin", en);

/**
 * The sample page that draws each standard template in the Templates gallery (plan "Framework for making templates", first
 * step): the Look page's own pages for the back office and the staff screens, and sketches of their own for a menu on a TV,
 * a guest's ordering page and the three till arrangements. Sample data only, drawn as pictures (no grips), in the business's
 * own look, so the gallery shows what a template looks like here and not in a brochure.
 */
export function TemplateSample({ id, look, mode }: { id: string; look: Look; mode: Mode }) {
  switch (id) {
    case "backOffice":
      return (
        <Fitted look={look} mode={mode} width="desk">
          <BackOfficePage />
        </Fitted>
      );
    case "form":
      return (
        <Fitted look={look} mode={mode} width="phone">
          <FormPage />
        </Fitted>
      );
    case "detail":
      return (
        <Fitted look={look} mode={mode} width="phone">
          <DetailPage />
        </Fitted>
      );
    case "kitchenDisplay":
      return (
        <Fitted look={look} mode={mode} width="tv">
          <KitchenPage kitchen={kitchenLookOf(look)} />
        </Fitted>
      );
    case "menuTv":
      return (
        <Fitted look={look} mode={mode} width="tv">
          <MenuTvPage />
        </Fitted>
      );
    case "guestPage":
      return (
        <Fitted look={look} mode={mode} width="phone" noSidebar>
          <GuestPage />
        </Fitted>
      );
    case "tillGrid":
    case "tillTicketTop":
    case "tillFocus":
      // The till's order screen is drawn from its template data (sixth step), like the pages of the other kinds.
      return (
        <Fitted look={look} mode={mode} width="desk" noSidebar>
          <ArrangedPage page="order" arrangement={readyTemplate(id).pages.order!} width="desk" />
        </Fitted>
      );
    default:
      return (
        <Fitted look={look} mode={mode} width="phone">
          <ListPage />
        </Fitted>
      );
  }
}

/** The Look page's sample page a template is edited on; a template the Look page has no page for opens on the list. */
export function lookPageOf(id: string): SamplePage {
  return id === "form" || id === "detail" ? id : id === "kitchenDisplay" ? "kitchen" : "list";
}

/** The back office overview at a desk: the sidebar at the left, the band, and the cards of each group. */
function BackOfficePage() {
  const cards = (): [string, string][] => [
    [t("templates.boTeam"), t("templates.boTeamSub")],
    [t("templates.boRoles"), t("templates.boRolesSub")],
    [t("templates.boLook"), t("templates.boLookSub")],
    [t("templates.boBackups"), t("templates.boBackupsSub")],
  ];
  return (
    <>
      <header className="fc-header">
        <div className="fc-header__kicker">{t("templates.boKicker")}</div>
        <h1 className="fc-header__title">{t("templates.boTitle")}</h1>
      </header>
      <main className="fc-body">
        <p className="fc-lead">{t("templates.boIntro")}</p>
        <h2 className="fc-h2">{t("templates.boGroup")}</h2>
        <ul className="bo-sample__cards">
          {cards().map(([name, sub]) => (
            <li key={name} className="bo-card">
              <strong>{name}</strong>
              <span className="fc-line__sub">{sub}</span>
            </li>
          ))}
        </ul>
      </main>
    </>
  );
}

/** A menu on a TV for customers: the business's name, two columns of dishes with their prices, no buttons. */
function MenuTvPage() {
  const column = (title: string, lines: [string, string][]) => (
    <section className="bo-menutv__column">
      <h2>{title}</h2>
      {lines.map(([name, price]) => (
        <Row key={name} label={name} value={price} />
      ))}
    </section>
  );
  return (
    <main className="bo-menutv">
      <header className="bo-menutv__head">
        <strong>{t("templates.menuName")}</strong>
        <span>{t("templates.menuToday")}</span>
      </header>
      <div className="bo-menutv__columns">
        {column(t("templates.menuStarters"), [
          [t("templates.menuDish1"), "€9.50"],
          [t("templates.menuDish2"), "€8.00"],
          [t("templates.menuDish3"), "€11.00"],
        ])}
        {column(t("templates.menuMains"), [
          [t("templates.menuDish4"), "€18.50"],
          [t("templates.menuDish5"), "€16.00"],
          [t("templates.menuDish6"), "€21.00"],
        ])}
      </div>
    </main>
  );
}

/** A guest's ordering page on their own phone: the dishes with a button each, and the order so far at the bottom. */
function GuestPage() {
  const dishes = (): [string, string][] => [
    [t("templates.menuDish4"), "€18.50"],
    [t("templates.menuDish5"), "€16.00"],
    [t("templates.menuDish2"), "€8.00"],
  ];
  return (
    <>
      <header className="fc-header">
        <div className="fc-header__kicker">{t("templates.menuName")}</div>
        <h1 className="fc-header__title">{t("templates.guestTitle")}</h1>
      </header>
      <main className="fc-body">
        <Field label={t("templates.guestWhen")} value={t("templates.guestWhenValue")} />
        {dishes().map(([name, price]) => (
          <div key={name} className="fc-line bo-guest__line">
            <span className="fc-line__label">{name}</span>
            <span className="fc-line__value">{price}</span>
            <span className="fc-button fc-button--secondary bo-guest__add">{t("templates.guestAdd")}</span>
          </div>
        ))}
      </main>
      <div className="fc-header__action-menu bo-guest__bar">
        <span>{t("templates.guestSoFar", { count: 2, total: "€34.50" })}</span>
        <span className="fc-button">{t("templates.guestOrder")}</span>
      </div>
    </>
  );
}
