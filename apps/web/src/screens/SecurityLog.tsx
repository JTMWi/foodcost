import { useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";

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
const WHAT: Record<string, string> = {
  "sign_in.ok": "Signed in",
  "sign_in.password_ok": "Password right, waiting for the two-factor code",
  "sign_in.failed": "Wrong password",
  "sign_in.throttled": "Too many sign-ins from one address, slowed down",
  "sign_in.refused_locked": "Sign-in refused: account locked",
  "account.locked": "Account locked for 15 minutes after 10 wrong passwords",
  "two_factor.failed": "Wrong two-factor code",
  "two_factor.enabled": "Two-factor sign-in turned on",
  "two_factor.disabled": "Two-factor sign-in turned off",
  "password.changed": "Password changed",
  "session.expired": "Signed out: session too old",
  "session.revoked": "Signed out a device",
  "sessions.revoked": "Signed out other devices",
  sign_up: "Account created",
  "sign_up.refused": "Account creation refused",
  "member.role_changed": "Role changed",
  "member.removed": "Person removed",
  "invitation.created": "Invitation sent",
  "invitation.cancelled": "Invitation cancelled",
  "invitation.accepted": "Invitation accepted",
  "password_confirm.ok": "Password typed again",
  "password_confirm.failed": "Wrong password when asked again",
  "password_confirm.refused_locked": "Password check refused: account locked",
  "backup.restored": "Backup restored",
  "backup.downloaded": "Backup downloaded",
  "backup.deleted": "Backup deleted",
  "backup.encryption_removed": "Backup encryption turned off",
  "backup.location_removed": "Backup location removed",
  "undo.refused": "Undo refused: needs more rights",
  "access.refused": "Refused: the role doesn't allow it",
};

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong. Try again.");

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
    <Body>
      <ScreenHeader kicker="Account" title="Security log" />
      <p className="fc-lead">
        Kept for 180 days. Wrong passwords and lock-outs show the address they came from: if you don't recognise one, change your password
        and turn on two-factor sign-in.
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      {events === null && !error ? <p>Loading…</p> : null}
      {events?.length === 0 ? <p>Nothing logged yet.</p> : null}
      {events?.map((e) => (
        <Line
          key={e.id}
          label={WHAT[e.kind] ?? e.kind}
          value={when(e.at)}
          sub={
            [
              e.email,
              e.ip ? `from ${e.ip}` : "",
              e.detail?.role ? `role: ${String(e.detail.role)}` : "",
              e.detail?.from ? `from ${String(e.detail.from)}` : "",
              e.detail?.file ? String(e.detail.file) : "",
            ]
              .filter(Boolean)
              .join(" · ") || undefined
          }
        />
      ))}
      {events && events.length > 0 && more ? (
        <Actions>
          <Button variant="secondary" onClick={() => void load(events.at(-1)!.at)}>
            Show older
          </Button>
        </Actions>
      ) : null}
    </Body>
  );
}
