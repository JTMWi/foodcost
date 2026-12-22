import { Body, ButtonLink, linkIn, menuWords, ScreenHeader, textsOf, type MainMenu } from "@foodcost/ui";
import { runsBusiness, type Me } from "./api.ts";
import { barItems } from "./menus.tsx";
import en from "./locales/en/menus.json";

const t = textsOf("web", en);

/** "More": the menus that did not fit in the bar, and the person's own account. */
export function MoreScreen({ menus, me }: { menus: MainMenu[]; me: Me }) {
  const { more: rest } = barItems(menus, { label: "" });
  const own = runsBusiness(me.activeCompany?.role ?? "");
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
        <ButtonLink href="#account">{own ? t("menus.admin") : t("menus.you")}</ButtonLink>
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
        {links.map((l) => (
          <ButtonLink key={l.id} href={linkIn("web", l.href)}>
            {menuWords(l.label)}
          </ButtonLink>
        ))}
      </Body>
    </>
  );
}
