import { useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, Line, Notice, ScreenHeader, textsOf, dateLocale } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/securityLog.json";

const t = textsOf("admin", en);

interface SecurityEvent {
  id: string;
  at: number;
  kind: string;
  userId: string | null;
  email: string | null;
  ip: string | null;
  detail: Record<string, unknown> | null;
}

/** Plain words for each kind of event; anything new falls back to its code. */
const WHAT = (): Record<string, string> => ({
  "sign_in.ok": t("securityLog.signedIn"),
  "sign_in.password_ok": t("securityLog.passwordRightWaitingForTheTwo"),
  "sign_in.failed": t("securityLog.wrongPassword"),
  "sign_in.throttled": t("securityLog.tooManySignInsFromOne"),
  "sign_in.refused_locked": t("securityLog.signInRefusedAccountLocked"),
  "account.locked": t("securityLog.accountLockedFor15MinutesAfter"),
  "two_factor.failed": t("securityLog.wrongTwoFactorCode"),
  "two_factor.enabled": t("securityLog.twoFactorSignInTurnedOn"),
  "two_factor.disabled": t("securityLog.twoFactorSignInTurnedOff"),
  "password.changed": t("securityLog.passwordChanged"),
  "password.reset_by_admin": t("securityLog.temporaryPasswordGiven"),
  "password.reset_link_made": t("securityLog.resetLinkMade"),
  "password.reset_with_link": t("securityLog.passwordChosenWithLink"),
  "password.reset_with_link.failed": t("securityLog.resetLinkRefused"),
  "session.expired": t("securityLog.signedOutSessionTooOld"),
  "session.revoked": t("securityLog.signedOutADevice"),
  "sessions.revoked": t("securityLog.signedOutOtherDevices"),
  sign_up: t("securityLog.accountCreated"),
  "sign_up.refused": t("securityLog.accountCreationRefused"),
  "member.role_changed": t("securityLog.roleChanged"),
  "role.made": t("securityLog.roleMade"),
  "role.changed": t("securityLog.roleEdited"),
  "role.removed": t("securityLog.roleRemoved"),
  "member.removed": t("securityLog.personRemoved"),
  "invitation.created": t("securityLog.invitationSent"),
  "invitation.cancelled": t("securityLog.invitationCancelled"),
  "invitation.accepted": t("securityLog.invitationAccepted"),
  "password_confirm.ok": t("securityLog.passwordTypedAgain"),
  "password_confirm.failed": t("securityLog.wrongPasswordWhenAskedAgain"),
  "password_confirm.refused_locked": t("securityLog.passwordCheckRefusedAccountLocked"),
  "backup.restored": t("securityLog.backupRestored"),
  "backup.downloaded": t("securityLog.backupDownloaded"),
  "backup.deleted": t("securityLog.backupDeleted"),
  "backup.encryption_removed": t("securityLog.backupEncryptionTurnedOff"),
  "backup.location_removed": t("securityLog.backupLocationRemoved"),
  "undo.refused": t("securityLog.undoRefusedNeedsMoreRights"),
  "access.refused": t("securityLog.refusedTheRoleDoesnTAllow"),
  "backoffice.refused": t("securityLog.backOfficeRefusedNoTwoStep"),
  "backoffice.two_step": t("securityLog.backOfficeTwoStepChanged"),
  "look.changed": t("securityLog.lookChanged"),
});

const when = (ms: number) =>
  new Date(ms).toLocaleString(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : t("securityLog.somethingWentWrongTryAgain"));

/** Account > Security log (owners and admins): sign-ins, lock-outs, role changes, restores and refusals, newest first. */
export function SecurityLog() {
  const [events, setEvents] = useState<SecurityEvent[] | null>(null);
  const [more, setMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = (before?: number) =>
    api<SecurityEvent[]>(`/kitchen/security-log?limit=100${before ? `&before=${before}` : ""}`).then(
      (page) => {
        setEvents((old) => [...(before ? (old ?? []) : []), ...page]);
        setMore(page.length === 100);
      },
      (e) => setError(errorText(e)),
    );
  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      <ScreenHeader kicker={t("securityLog.account")} title={t("securityLog.securityLog")} />
      <Body>
        <p className="fc-lead">{t("securityLog.keptFor180DaysWrongPasswords")}</p>
        {error && (
          <Notice tone="error" toast>
            {error}
          </Notice>
        )}
        {events === null && !error ? <EmptyState>{t("securityLog.loading")}</EmptyState> : null}
        {events?.length === 0 ? <EmptyState>{t("securityLog.nothingLoggedYet")}</EmptyState> : null}
        {events?.map((e) => (
          <Line
            key={e.id}
            label={WHAT()[e.kind] ?? e.kind}
            value={when(e.at)}
            sub={
              [
                e.email,
                e.ip ? `from ${e.ip}` : "",
                e.detail?.role ? `role: ${String(e.detail.role)}` : "",
                e.detail?.from ? `from ${String(e.detail.from)}` : "",
                e.detail?.file ? String(e.detail.file) : "",
                e.detail?.with ? `with ${String(e.detail.with)}` : "",
                e.detail?.reason ? String(e.detail.reason).replaceAll("_", " ") : "",
              ]
                .filter(Boolean)
                .join(" · ") || undefined
            }
          />
        ))}
        {events && events.length > 0 && more ? (
          <Actions>
            <Button variant="secondary" onClick={() => void load(events.at(-1)!.at)}>
              {t("securityLog.showOlder")}
            </Button>
          </Actions>
        ) : null}
      </Body>
    </>
  );
}
