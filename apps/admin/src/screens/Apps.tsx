import { useEffect, useState } from "react";
import { Body, FilterChips, Notice, productName, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, errorText, type Apps } from "../api.ts";
import en from "../locales/en/apps.json";

const t = textsOf("admin", en);

const onOff = (): { value: "on" | "off"; label: string }[] => [
  { value: "on", label: t("apps.on") },
  { value: "off", label: t("apps.off") },
];

/** Which apps this business uses. Switching one off hides it and closes its routes for everyone; nothing is deleted. */
export function AppsScreen({ onChanged }: { onChanged: () => void }) {
  const [apps, setApps] = useState<Apps | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Apps>("/kitchen/apps").then(setApps, (e) => setError(errorText(e)));
  }, []);
  async function setApp(name: keyof Apps, on: boolean) {
    setError(null);
    try {
      setApps(await api<Apps>("/kitchen/apps", { method: "PUT", body: { [name]: on } }));
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }
  const choice = (name: keyof Apps, label: string, hint: string) =>
    apps ? (
      <>
        <p className="fc-line__label">{label}</p>
        <FilterChips
          label={label}
          value={apps[name] === false ? "off" : "on"}
          onChange={(v) => void setApp(name, v === "on")}
          options={onOff()}
        />
        <p className="fc-line__sub">{hint}</p>
      </>
    ) : null;
  return (
    <>
      <ScreenHeader kicker={t("apps.backOffice")} title={t("apps.apps")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <p className="fc-line__sub">{t("apps.intro", { product: productName() })}</p>
        {choice("kitchen", t("apps.foodCosting"), t("apps.foodCostingHint"))}
        {apps?.kitchen ? choice("stock", t("apps.stock"), t("apps.stockHint")) : null}
        {apps?.kitchen && apps.stock !== false ? choice("inventory", t("apps.stockApp"), t("apps.stockAppHint")) : null}
        {apps?.kitchen ? choice("till", t("apps.till"), t("apps.tillHint")) : null}
        {choice("shifts", t("apps.shiftPlanning"), t("apps.shiftPlanningHint"))}
        {apps?.shifts ? choice("tasks", t("apps.tasks"), t("apps.tasksHint")) : null}
        {apps?.shifts ? choice("dimona", t("apps.dimona"), t("apps.dimonaHint")) : null}
        {choice("screens", t("apps.screens"), t("apps.screensHint"))}
        {choice("accounting", t("apps.accounting"), t("apps.accountingHint"))}
        {apps?.kitchen ? choice("quotes", t("apps.quotes"), t("apps.quotesHint")) : null}
        {apps?.kitchen ? choice("requests", t("apps.requests"), t("apps.requestsHint")) : null}
        {apps?.kitchen ? choice("mealplan", t("apps.mealplan"), t("apps.mealplanHint")) : null}
        {apps?.kitchen && apps.stock !== false ? choice("online", t("apps.online"), t("apps.onlineHint")) : null}
        {choice("floor", t("apps.floor"), t("apps.floorHint"))}
        {choice("loyalty", t("apps.loyalty"), t("apps.loyaltyHint"))}
      </Body>
    </>
  );
}
