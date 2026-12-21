import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, TextField, textsOf, useLeaveWarning } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/welcome.json";

const t = textsOf("web", en);

interface Address {
  street: string;
  postalCode: string;
  city: string;
  country: string;
}
interface Details {
  me: { id: string; name: string } | null;
  canSeal: boolean;
  required: boolean;
  nationalNumber?: string | null;
  iban?: string | null;
  address?: Address | null;
}
const NO_ADDRESS: Address = { street: "", postalCode: "", city: "", country: "" };

/**
 * "About you" (ADR 0043, phase 3): the person types their own national number, home address and bank account after they have
 * signed in. Every field is optional and "Later" is always there, unless the business asked for the details (then there is no
 * "Later" here, and nothing else in the app is closed). What is saved is shown again here, to the person only, with no extra step.
 */
export function Welcome({ go }: { go: (path: string) => void }) {
  const [details, setDetails] = useState<Details | null | undefined>(undefined);
  const [number, setNumber] = useState("");
  const [iban, setIban] = useState("");
  const [address, setAddress] = useState<Address>(NO_ADDRESS);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const leave = useLeaveWarning();

  useEffect(() => {
    api<Details>("/kitchen/my/details").then(
      (d) => {
        setDetails(d);
        setNumber(d.nationalNumber ?? "");
        setIban(d.iban ?? "");
        setAddress(d.address ?? NO_ADDRESS);
      },
      () => setDetails(null),
    );
  }, []);

  const header = <ScreenHeader kicker={t("welcome.you")} title={t("welcome.title")} />;
  if (details === undefined)
    return (
      <>
        {header}
        <Body>{null}</Body>
      </>
    );
  if (!details || !details.me)
    return (
      <>
        {header}
        <Body>
          <p className="fc-lead">{t("welcome.notAPerson")}</p>
          <Actions>
            <Button onClick={() => go("home")}>{t("welcome.home")}</Button>
          </Actions>
        </Body>
      </>
    );
  if (!details.canSeal)
    return (
      <>
        {header}
        <Body>
          <p className="fc-lead">{t("welcome.noKey")}</p>
          <Actions>
            <Button onClick={() => go("home")}>{t("welcome.home")}</Button>
          </Actions>
        </Body>
      </>
    );

  const was = {
    number: details.nationalNumber ?? "",
    iban: details.iban ?? "",
    address: details.address ?? NO_ADDRESS,
  };
  const addressChanged = (Object.keys(NO_ADDRESS) as (keyof Address)[]).some((k) => address[k] !== was.address[k]);
  const set = (k: keyof Address) => (v: string) => setAddress((a) => ({ ...a, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body: Record<string, unknown> = {};
    if (number !== was.number) body.nationalNumber = number;
    if (iban !== was.iban) body.iban = iban;
    if (addressChanged) body.address = address;
    if (Object.keys(body).length === 0) return go("home");
    setBusy(true);
    setErrors({});
    try {
      await api("/kitchen/my/details", { method: "PUT", body });
      setSaved(true);
    } catch (err) {
      const field = err instanceof ApiError && err.field ? err.field : "form";
      setErrors({ [field]: err instanceof Error ? err.message : t("welcome.failed") });
    } finally {
      setBusy(false);
    }
  }

  if (saved)
    return (
      <>
        {header}
        <Body>
          <Notice>{t("welcome.saved")}</Notice>
          <Actions>
            <Button onClick={() => go("home")}>{t("welcome.home")}</Button>
          </Actions>
        </Body>
      </>
    );

  return (
    <>
      {header}
      <Body>
        <form onSubmit={submit} noValidate {...leave}>
          <p className="fc-lead">{t("welcome.intro")}</p>
          {details.required ? <Notice>{t("welcome.requiredNote")}</Notice> : null}
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
          <h2 className="fc-h2">{t("welcome.idHeading")}</h2>
          <TextField
            label={t("welcome.nationalNumber")}
            value={number}
            onChange={setNumber}
            inputMode="numeric"
            autoComplete="off"
            hint={t("welcome.nationalNumberHint")}
            error={errors.nationalNumber}
          />
          <h2 className="fc-h2">{t("welcome.addressHeading")}</h2>
          <TextField
            label={t("welcome.street")}
            value={address.street}
            onChange={set("street")}
            autoComplete="address-line1"
            error={errors.street}
          />
          <TextField
            label={t("welcome.postalCode")}
            value={address.postalCode}
            onChange={set("postalCode")}
            autoComplete="postal-code"
            error={errors.postalCode}
          />
          <TextField
            label={t("welcome.city")}
            value={address.city}
            onChange={set("city")}
            autoComplete="address-level2"
            error={errors.city}
          />
          <TextField
            label={t("welcome.country")}
            value={address.country}
            onChange={set("country")}
            autoComplete="country-name"
            hint={t("welcome.countryHint")}
            error={errors.country}
          />
          <h2 className="fc-h2">{t("welcome.bankHeading")}</h2>
          <TextField
            label={t("welcome.iban")}
            value={iban}
            onChange={setIban}
            autoComplete="off"
            hint={t("welcome.ibanHint")}
            error={errors.iban}
          />
          <p className="fc-line__sub">{t("welcome.privacy")}</p>
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("welcome.saving") : t("welcome.save")}
            </Button>
            {details.required ? null : (
              <Button variant="secondary" onClick={() => go("home")}>
                {t("welcome.later")}
              </Button>
            )}
          </Actions>
        </form>
      </Body>
    </>
  );
}
