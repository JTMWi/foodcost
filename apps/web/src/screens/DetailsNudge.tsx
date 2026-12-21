import { useEffect, useState } from "react";
import { Actions, ButtonLink, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/detailsNudge.json";

const t = textsOf("web", en);

/**
 * A short reminder on Home while the person has not given all of their personal details (ADR 0043, phase 3). It only links to
 * the About you page: nothing is blocked, and it says nothing where the server can't keep the details or the login is nobody.
 */
export function DetailsNudge() {
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    api<{ me: unknown; canSeal: boolean; has: { nationalNumber: boolean; iban: boolean; address: boolean } }>("/kitchen/my/details").then(
      (d) => setMissing(!!d.me && d.canSeal && !(d.has.nationalNumber && d.has.iban && d.has.address)),
      () => setMissing(false),
    );
  }, []);
  if (!missing) return null;
  return (
    <>
      <p className="fc-lead">{t("detailsNudge.missing")}</p>
      <Actions>
        <ButtonLink href="#welcome" variant="secondary">
          {t("detailsNudge.fillIn")}
        </ButtonLink>
      </Actions>
    </>
  );
}
