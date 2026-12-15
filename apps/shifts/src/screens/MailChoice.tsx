import { useEffect, useState } from "react";
import { textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import { Check } from "../form.tsx";
import { NotifyKinds } from "./NotifyKinds.tsx";
import en from "../locales/en/mine.json";

const t = textsOf("shifts", en);
interface Mine {
  me: { id: string } | null;
  serverOn?: boolean;
  hasEmail?: boolean;
  optedOut?: boolean;
}

/** On My shifts: a person's own choice about mail. Nothing shows while the business has mail off. */
export function MailChoice() {
  const [mine, setMine] = useState<Mine | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    api<Mine>("/kitchen/my/mail").then(setMine, () => setMine(null));
  }, []);
  if (!mine?.me || !mine.serverOn) return null;
  async function choose(wants: boolean) {
    setSaved(false);
    try {
      await api("/kitchen/my/mail", { method: "PUT", body: { optOut: !wants } });
      setMine((m) => (m ? { ...m, optedOut: !wants } : m));
      setSaved(true);
    } catch {
      /* the box stays as it was */
    }
  }
  return (
    <>
      <h2 className="fc-h2">{t("mine.mailTitle")}</h2>
      {mine.hasEmail ? (
        <>
          <Check label={t("mine.mailOn")} checked={!mine.optedOut} onChange={(on) => void choose(on)} />
          {mine.optedOut ? null : <NotifyKinds channel="mail" />}
        </>
      ) : (
        <p className="fc-muted">{t("mine.mailNoAddress")}</p>
      )}
      {saved ? <p className="fc-muted">{t("mine.mailSaved")}</p> : null}
    </>
  );
}
