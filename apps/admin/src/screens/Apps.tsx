import { useEffect, useState } from "react";
import { Actions, Body, Button, FilterChips, Notice, TextField, dateLocale, productName, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, errorText, type Apps } from "../api.ts";
import en from "../locales/en/apps.json";

const t = textsOf("admin", en);

/** The licence of the template editor as `GET /apps/licence` answers it (ADR 0050, fifth step). */
interface Licence {
  /** True where this server checks codes: the editor then goes on only by entering one. */
  needed: boolean;
  licence: { customer: string; vat: string | null; made: string; until: string | null; ended: boolean; daysLeft: number | null } | null;
  endsSoon: boolean;
}
const day = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" });

const onOff = (): { value: "on" | "off"; label: string }[] => [
  { value: "on", label: t("apps.on") },
  { value: "off", label: t("apps.off") },
];

/** Which apps this business uses. Switching one off hides it and closes its routes for everyone; nothing is deleted. */
export function AppsScreen({ onChanged }: { onChanged: () => void }) {
  const [apps, setApps] = useState<Apps | null>(null);
  const [licence, setLicence] = useState<Licence | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [entering, setEntering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Apps>("/kitchen/apps").then(setApps, (e) => setError(errorText(e)));
    api<Licence>("/kitchen/apps/licence").then(setLicence, () => setLicence(null));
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
  async function enterCode() {
    setCodeError(null);
    setEntering(true);
    try {
      const r = await api<Licence & { apps: Apps }>("/kitchen/apps/licence", { method: "POST", body: { code: code.trim() } });
      setLicence(r);
      setApps(r.apps);
      setCode("");
      onChanged();
    } catch (e) {
      setCodeError(errorText(e));
    } finally {
      setEntering(false);
    }
  }
  /** The line under the template editor: what the code says, or that one is needed. */
  const licenceWords = (): string | null => {
    if (!licence) return null;
    const l = licence.licence;
    if (!l) return licence.needed ? t("apps.licenceNeeded") : null;
    if (l.ended) return t("apps.licenceEnded", { customer: l.customer, until: day(l.until!) });
    if (l.until) return t(licence.endsSoon ? "apps.licenceEndsSoon" : "apps.licenceUntil", { customer: l.customer, until: day(l.until) });
    return t("apps.licenceNoEnd", { customer: l.customer });
  };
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
        {apps?.stock !== false ? choice("foodsafety", t("apps.foodsafety"), t("apps.foodsafetyHint")) : null}
        {apps?.kitchen ? choice("mealplan", t("apps.mealplan"), t("apps.mealplanHint")) : null}
        {apps?.kitchen && apps.stock !== false ? choice("online", t("apps.online"), t("apps.onlineHint")) : null}
        {choice("floor", t("apps.floor"), t("apps.floorHint"))}
        {choice("loyalty", t("apps.loyalty"), t("apps.loyaltyHint"))}
        {apps && licence?.needed && !(licence.licence && !licence.licence.ended) ? (
          <>
            <p className="fc-line__label">{t("apps.templates")}</p>
            <p className="fc-line__sub">{t("apps.templatesHint")}</p>
          </>
        ) : (
          choice("templates", t("apps.templates"), t("apps.templatesHint"))
        )}
        {licenceWords() ? <p className="fc-line__sub">{licenceWords()}</p> : null}
        {apps && licence?.needed ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void enterCode();
            }}
          >
            <TextField
              label={t("apps.licenceCode")}
              value={code}
              onChange={setCode}
              autoComplete="off"
              error={codeError}
              hint={t("apps.licenceCodeHint")}
            />
            <Actions>
              <Button type="submit" variant="secondary" disabled={entering || !code.trim()}>
                {entering ? t("apps.entering") : t("apps.enterCode")}
              </Button>
            </Actions>
          </form>
        ) : null}
      </Body>
    </>
  );
}
