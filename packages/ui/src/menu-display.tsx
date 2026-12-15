import { useEffect, type CSSProperties } from "react";
import { numberFormatter } from "./numbers";
import { t } from "./texts";
import { allergenNames as names } from "./allergen-words";
import { ChannelIcon, channelWords, type Channel } from "./channel-icon";
import "./menu-display.css";

/*
 * A built menu (ADR 0029, phase 6): the live dishes and prices laid out in one of three styles with the owner's colours and fonts.
 * The paired screen and the back office preview both draw this component from the same answer, so what the owner checks is what the
 * TV shows. Customer fields only. It asks the browser for nothing except the font style sheets of the two families the menu uses.
 */
export interface BuiltItem {
  id: string;
  name: string;
  description: string | null;
  priceCents: number | null;
  /** The price per kind of sale, when the look has price columns. */
  prices?: Partial<Record<Channel, number | null>>;
  soldOut: boolean;
  allergens: { known: boolean; contains: string[]; mayContain: string[] };
}
export interface BuiltLook {
  style: "list" | "cards" | "board";
  theme: "light" | "dark" | "contrast";
  brand: string | null;
  headingFont: string | null;
  bodyFont: string | null;
  title: string;
  textSize: 1 | 2 | 3;
  showPrices: boolean;
  showAllergens: boolean;
  showLogo: boolean;
  /** Kinds of price side by side; empty or left out = one price, the menu's own. */
  priceColumns?: Channel[];
  priceHeaders?: "words" | "icons";
}
export interface BuiltMenuData {
  menuName: string;
  look: BuiltLook;
  currency: string;
  /** The logo's picture id (changes with the picture) or null. */
  logo: string | null;
  categories: { name: string | null; items: BuiltItem[] }[];
  /** CSS font-family lists for the headings and the text, with a fallback behind the chosen family. */
  fontStacks?: { heading: string | null; body: string | null };
  /** The fonts of this menu that the business added itself. */
  ownFonts?: string[];
}

/**
 * Loads the style sheet of a font family once. A built-in family is a folder of the screen app (`base`); one the business added itself
 * (`own`) comes from the business's own font address (`ownBase`), still on this server.
 */
function useFonts(base: string, ids: (string | null)[], own: string[] = [], ownBase?: string) {
  const key = ids.filter(Boolean).join(",");
  const ownKey = own.join(",");
  useEffect(() => {
    const mine = ownKey.split(",");
    for (const id of key.split(",").filter(Boolean)) {
      const href = `${ownBase && mine.includes(id) ? ownBase : base}${id}/faces.css`;
      if (document.querySelector(`link[data-menu-font="${id}"]`)) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.dataset.menuFont = id;
      document.head.appendChild(link);
    }
  }, [base, key, ownKey, ownBase]);
}

export function BuiltMenuView(props: {
  data: BuiltMenuData;
  /** The header line when the menu has no title of its own (the site's name). */
  fallbackTitle: string;
  /** Where the logo picture is served, with its version; null shows none. */
  logoSrc: string | null;
  /** Where the font folders are (the screen app's `/screen/fonts/`). */
  fontsBase: string;
  /** Where the fonts the business added itself are served (the same folders, behind the page's own sign-in). */
  ownFontsBase?: string;
  /** Shows a small "no connection" line above the menu. */
  notice?: string | null;
}) {
  const { data, fallbackTitle, logoSrc, fontsBase, ownFontsBase, notice } = props;
  const { look } = data;
  useFonts(fontsBase, [look.headingFont, look.bodyFont], data.ownFonts, ownFontsBase);
  const money = (cents: number) => numberFormatter({ style: "currency", currency: data.currency }).format(cents / 100);
  const vars: Record<string, string> = {};
  if (look.brand) vars["--mb-brand"] = look.brand;
  if (data.fontStacks?.heading) vars["--mb-heading-font"] = data.fontStacks.heading;
  if (data.fontStacks?.body) vars["--mb-body-font"] = data.fontStacks.body;
  const title = look.title || fallbackTitle;
  const columns = look.showPrices ? (look.priceColumns ?? []) : [];
  const head = (channel: Channel) => (look.priceHeaders === "icons" ? <ChannelIcon channel={channel} /> : channelWords(channel));
  return (
    <main className={`mb mb--${look.style} mb--${look.theme} mb--size${look.textSize}`} style={vars as CSSProperties}>
      <header className="mb-head">
        {look.showLogo && logoSrc ? <img className="mb-logo" src={logoSrc} alt="" /> : null}
        <h1>{title}</h1>
      </header>
      {notice ? <p className="mb-note">{notice}</p> : null}
      {data.categories.length === 0 ? <p className="mb-note">{t("menuDisplay.nothingYet")}</p> : null}
      <div className="mb-body">
        {data.categories.map((cat) => (
          <section key={cat.name ?? ""} className="mb-cat">
            <h2>{cat.name ?? t("menuDisplay.otherCategory")}</h2>
            {columns.length ? (
              <div className="mb-line mb-line--head">
                <span className="mb-name" />
                <span className="mb-prices">
                  {columns.map((channel) => (
                    <span key={channel} className={look.priceHeaders === "icons" ? "mb-col mb-col--icon" : "mb-col"}>
                      {head(channel)}
                    </span>
                  ))}
                </span>
              </div>
            ) : null}
            <div className="mb-items">
              {cat.items.map((item) => (
                <article key={item.id} className={item.soldOut ? "mb-item mb-item--out" : "mb-item"}>
                  <div className="mb-line">
                    <span className="mb-name">{item.name}</span>
                    {item.soldOut ? <span className="mb-out">{t("menuDisplay.soldOut")}</span> : null}
                    {!item.soldOut && columns.length ? (
                      <span className="mb-prices">
                        {columns.map((channel) => {
                          const cents = item.prices?.[channel] ?? null;
                          return (
                            <span key={channel} className="mb-col">
                              <span className="mb-col-label">{head(channel)}</span>
                              {cents == null ? null : <span className="mb-price">{money(cents)}</span>}
                            </span>
                          );
                        })}
                      </span>
                    ) : null}
                    {!item.soldOut && !columns.length && look.showPrices && item.priceCents != null ? (
                      <span className="mb-price">{money(item.priceCents)}</span>
                    ) : null}
                  </div>
                  {item.description ? <p className="mb-desc">{item.description}</p> : null}
                  {look.showAllergens ? (
                    item.allergens.known ? (
                      <>
                        {item.allergens.contains.length ? (
                          <p className="mb-allergens">{t("menuDisplay.contains", { list: names(item.allergens.contains) })}</p>
                        ) : null}
                        {item.allergens.mayContain.length ? (
                          <p className="mb-allergens">{t("menuDisplay.mayContain", { list: names(item.allergens.mayContain) })}</p>
                        ) : null}
                      </>
                    ) : (
                      <p className="mb-allergens">{t("menuDisplay.askStaff")}</p>
                    )
                  ) : null}
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>
    </main>
  );
}
