import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, TextField } from "@foodcost/ui";
import { api, ApiError, type Me } from "../api.ts";
import { ROLE_NAMES } from "./Team.tsx";

interface InvitationInfo {
  email: string;
  role: string;
  companyName: string;
  inviterName: string;
  expiresAt: number;
  hasAccount: boolean;
}

/**
 * Opened from an invitation link (#join/<id>): makes the account (or signs in to an existing one)
 * with the address the invitation was sent to, joins the business and opens it.
 */
export function Join({ id, me, onDone }: { id: string; me: Me | null; onDone: () => void }) {
  const [info, setInfo] = useState<InvitationInfo | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<InvitationInfo>(`/invitations/${encodeURIComponent(id)}`).then(setInfo, (e: Error) => setProblem(e.message));
  }, [id]);

  async function accept() {
    const res = await api<{ invitation?: { organizationId?: string } }>("/auth/organization/accept-invitation", {
      method: "POST",
      body: { invitationId: id },
    });
    const companyId = res.invitation?.organizationId;
    if (companyId) await api("/auth/organization/set-active", { method: "POST", body: { organizationId: companyId } });
    window.location.hash = "recipes";
    onDone();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    setBusy(true);
    setError(null);
    try {
      if (needsCode) {
        await api("/auth/two-factor/verify-totp", { method: "POST", body: { code: code.replace(/\s/g, "") } });
      } else if (me) {
        // Already signed in with the invited address: only the joining is left.
      } else if (info.hasAccount) {
        const res = await api<{ twoFactorRedirect?: boolean }>("/auth/sign-in/email", {
          method: "POST",
          body: { email: info.email, password },
        });
        if (res.twoFactorRedirect) {
          setNeedsCode(true);
          return;
        }
      } else {
        if (!name.trim()) {
          setError("Enter your name, as your team knows you.");
          return;
        }
        await api("/auth/sign-up/email", {
          method: "POST",
          body: { name: name.trim(), email: info.email, password },
          headers: { "x-invitation-id": id },
        });
      }
      await accept();
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? "That password isn't right for this account. Try again, or ask an admin for a temporary one."
          : err instanceof Error
            ? err.message
            : "Something went wrong. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (problem) {
    return (
      <>
        <ScreenHeader kicker="Foodcost" title="Invitation" />
        <Body>
          <Notice tone="error">{problem}</Notice>
          <Actions>
            <Button
              variant="secondary"
              onClick={() => {
                window.location.hash = "recipes";
                onDone();
              }}
            >
              Go to sign-in
            </Button>
          </Actions>
        </Body>
      </>
    );
  }
  if (!info)
    return (
      <Body>
        <p>Opening your invitation…</p>
      </Body>
    );

  const role = ROLE_NAMES[info.role] ?? info.role;
  const otherAccount = me && me.user.email.toLowerCase() !== info.email.toLowerCase();
  return (
    <>
      <ScreenHeader kicker={info.inviterName ? `${info.inviterName} invited you` : "You're invited"} title={`Join ${info.companyName}`} />
      <Body>
        <Line label="Your email" value={info.email} />
        <Line label="Your role" value={role} />
        {otherAccount ? (
          <>
            <Notice>
              You're signed in as {me.user.email}. This invitation is for {info.email}: sign out first, then open the link again.
            </Notice>
            <Actions>
              <Button
                onClick={async () => {
                  await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {});
                  onDone();
                }}
              >
                Sign out
              </Button>
            </Actions>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            {error ? <Notice tone="error">{error}</Notice> : null}
            {needsCode ? (
              <TextField
                label="6-digit code from your authenticator app"
                value={code}
                onChange={setCode}
                inputMode="numeric"
                autoComplete="one-time-code"
                required
              />
            ) : me ? (
              <p className="fc-lead">You're signed in with this address. Join to see {info.companyName} next to your other businesses.</p>
            ) : info.hasAccount ? (
              <>
                <p className="fc-lead">You already have a Foodcost account with this address. Sign in to join.</p>
                <TextField
                  label="Password"
                  type="password"
                  value={password}
                  onChange={setPassword}
                  autoComplete="current-password"
                  required
                />
              </>
            ) : (
              <>
                <TextField
                  label="Your name"
                  value={name}
                  onChange={setName}
                  autoComplete="name"
                  required
                  hint="As your team knows you, for example Sam or Sam Peeters"
                />
                <TextField
                  label="Choose a password"
                  type="password"
                  value={password}
                  onChange={setPassword}
                  autoComplete="new-password"
                  required
                  hint="At least 12 characters. A few random words work well."
                />
              </>
            )}
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy
                  ? "One moment…"
                  : needsCode
                    ? "Check code"
                    : me || info.hasAccount
                      ? `Join ${info.companyName}`
                      : "Create my account and join"}
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}
