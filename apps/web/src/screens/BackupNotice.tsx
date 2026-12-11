import { useEffect, useState } from "react";
import { Notice, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/backupNotice.json";

const t = textsOf("web", en);

type Kind = "broken" | "failed" | "overdue" | "copyFailed";

/**
 * One line at the top of the account screen when backups need looking at, with the way to the Backups
 * screen: nobody opens that screen unasked. Drawn only for people who may manage backups (owners and admins);
 * the server refuses everyone else, and says nothing when all is well.
 */
export function BackupNotice() {
  const [kind, setKind] = useState<Kind | null>(null);
  useEffect(() => {
    let here = true;
    api<{ notice: Kind | null }>("/kitchen/backups/health").then(
      (r) => {
        if (here) setKind(r.notice);
      },
      // Not being able to ask is not news about backups.
      () => {},
    );
    return () => {
      here = false;
    };
  }, []);
  if (!kind) return null;
  const text = {
    broken: t("backupNotice.broken"),
    failed: t("backupNotice.failed"),
    overdue: t("backupNotice.overdue"),
    copyFailed: t("backupNotice.copyFailed"),
  }[kind];
  return (
    <Notice tone="error">
      {text} <a href="#account/backups">{t("backupNotice.seeBackups")}</a>
    </Notice>
  );
}
