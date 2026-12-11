import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { deviceTimeZone } from "./BusinessOptions.tsx";
import en from "../locales/en/newCompany.json";

const t = textsOf("web", en);

const COUNTRIES = () =>
  [
    { value: "BE", label: t("newCompany.belgium"), currency: "EUR" },
    { value: "NL", label: t("newCompany.netherlands"), currency: "EUR" },
    { value: "FR", label: t("newCompany.france"), currency: "EUR" },
    { value: "DE", label: t("newCompany.germany"), currency: "EUR" },
    { value: "CA", label: t("newCompany.canada"), currency: "CAD" },
    { value: "US", label: t("newCompany.unitedStates"), currency: "USD" },
  ] as const;
type Country = ReturnType<typeof COUNTRIES>[number]["value"];

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "company";

export function NewCompany({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [country, setCountry] = useState<Country>("BE");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError(t("newCompany.giveYourBusinessAName"));
    setBusy(true);
    setError(null);
    try {
      const c = COUNTRIES().find((x) => x.value === country)!;
      const slug = `${slugify(name)}-${Math.random().toString(36).slice(2, 6)}`;
      const created = await api<{ id: string }>("/auth/organization/create", {
        method: "POST",
        body: { name: name.trim(), slug, country, currency: c.currency, pricesIncludeTax: country === "US" || country === "CA" ? 0 : 1 },
      });
      await api("/auth/organization/set-active", { method: "POST", body: { organizationId: created.id } });
      // The business starts in this device's time zone; it can be changed under You. If this fails it keeps the server's.
      const timeZone = deviceTimeZone();
      if (timeZone) await api("/kitchen/options", { method: "PUT", body: { timeZone } }).catch(() => {});
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("newCompany.somethingWentWrongTryAgain"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("newCompany.almostThere")} title={t("newCompany.yourBusiness")} />
      <Body>
        <form onSubmit={submit} noValidate>
          <p className="fc-lead">{t("newCompany.pricesRecipesAndStaffBelongTo")}</p>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <TextField label={t("newCompany.businessName")} value={name} onChange={setName} autoComplete="organization" required />
          <SelectField
            label={t("newCompany.country")}
            value={country}
            onChange={setCountry}
            options={COUNTRIES().map(({ value, label }) => ({ value, label }))}
          />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("newCompany.oneMoment") : t("newCompany.start")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
