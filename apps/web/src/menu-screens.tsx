import {
  Body,
  ButtonLink,
  LinkLine,
  linkIn,
  menuWords,
  ownTabWords,
  productName,
  ScreenHeader,
  textsOf,
  type AppLink,
  type MainMenu,
} from "@foodcost/ui";
import type { Me } from "./api.ts";
import { barItems } from "./menus.tsx";
import en from "./locales/en/menus.json";

const t = textsOf("web", en);

/** "More": the menus that did not fit in the bar, and the person's own account. */
export function MoreScreen({ menus, me, links }: { menus: MainMenu[]; me: Me; links: AppLink[] }) {
  const { more: rest } = barItems(menus, me.activeCompany?.role ?? "", links);
  return (
    <>
      <ScreenHeader title={t("menus.moreTitle")} />
      <Body>
        <p>{t("menus.moreIntro")}</p>
        {rest.map((m) => (
          <ButtonLink key={m.id} href={linkIn("web", m.href)}>
            {menuWords(m.label)}
          </ButtonLink>
        ))}
        <ButtonLink href="#account">{ownTabWords(me.activeCompany?.role ?? "")}</ButtonLink>
        {links.map((l) => (
          <ButtonLink key={l.id} href={l.href} variant="secondary">
            {l.label ? menuWords(l.label) : productName()}
          </ButtonLink>
        ))}
      </Body>
    </>
  );
}

/** The set-up screens of one menu (`#settings/<menu>`): its Settings tab lists them. */
export function SettingsScreen({ menus, id }: { menus: MainMenu[]; id: string }) {
  const menu = menus.find((m) => m.id === id);
  const links = menu?.tabs.find((x) => x.id === "settings")?.links ?? [];
  return (
    <>
      <ScreenHeader title={t("menus.settingsTitle")} />
      <Body>
        {links.length ? <p>{t("menus.settingsIntro")}</p> : <p>{t("menus.settingsEmpty")}</p>}
        {/* Rows with a line between them, like every other list that opens something: not a stack of full-width buttons. */}
        <div className="fc-settings-rows">
          {links.map((l) => (
            <LinkLine key={l.id} href={linkIn("web", l.href)} label={menuWords(l.label)} value={<span aria-hidden="true">›</span>} />
          ))}
        </div>
      </Body>
    </>
  );
}
