import { kitchenLookOf, textsOf, type Look, type Mode } from "@foodcost/ui";
import en from "../locales/en/templates.json";
import { DetailPage, Field, Fitted, FormPage, KitchenPage, ListPage, Row, type SamplePage } from "./LookSamples.tsx";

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
      return (
        <Fitted look={look} mode={mode} width="tv">
          <TillPage arrangement={id} />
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

/**
 * A till screen in one of three arrangements: the product grid with the ticket at the right, the ticket across the top, or one
 * big ticket with a short queue of products. Neutral names and places, drawn in the business's look; the till itself draws its
 * screen with its own parts from the same choices (till contract).
 */
function TillPage({ arrangement }: { arrangement: "tillGrid" | "tillTicketTop" | "tillFocus" }) {
  const products = (): string[] => [
    t("templates.menuDish4"),
    t("templates.menuDish5"),
    t("templates.menuDish6"),
    t("templates.menuDish1"),
    t("templates.menuDish2"),
    t("templates.menuDish3"),
    t("templates.tillDrink1"),
    t("templates.tillDrink2"),
  ];
  const kind = arrangement === "tillGrid" ? "grid" : arrangement === "tillTicketTop" ? "top" : "focus";
  return (
    <main className={`bo-till bo-till--${kind}`}>
      <section className="bo-till__ticket" aria-label={t("templates.tillTicket")}>
        <h3>{t("templates.tillTable", { n: 4 })}</h3>
        <Row label={`2 × ${t("templates.menuDish4")}`} value="€37.00" />
        <Row label={`1 × ${t("templates.menuDish2")}`} value="€8.00" />
        <Row label={`3 × ${t("templates.tillDrink1")}`} value="€9.00" />
        <div className="fc-line fc-line--total">
          <span className="fc-line__label">{t("templates.tillTotal")}</span>
          <span className="fc-line__leader" aria-hidden="true" />
          <span className="fc-line__value">€54.00</span>
        </div>
      </section>
      <section className="bo-till__products" aria-label={t("templates.tillProducts")}>
        <div className="fc-chips">
          <span className="fc-chip" aria-pressed="true">
            {t("templates.tillFood")}
          </span>
          <span className="fc-chip">{t("templates.tillDrinks")}</span>
        </div>
        <div className="bo-till__grid">
          {products().map((p) => (
            <span key={p} className="bo-till__product">
              {p}
            </span>
          ))}
        </div>
      </section>
      <section className="bo-till__pay">
        <span className="fc-button">{t("templates.tillPay")}</span>
        <span className="fc-button fc-button--secondary">{t("templates.tillKitchen")}</span>
        <span className="fc-button fc-button--secondary">{t("templates.tillPark")}</span>
      </section>
    </main>
  );
}
