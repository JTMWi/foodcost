import { useEffect, useState, type FormEvent } from "react";
import { Actions, forgetStart, Body, Button, Line, Notice, ScreenHeader, TextField, productName, textsOf } from "@foodcost/ui";
import { api, ApiError, type Me } from "../api.ts";
import { ROLE_NAMES } from "../roleNames.ts";
import en from "../locales/en/join.json";

const t = textsOf("web", en);

interface InvitationInfo {
  email: string;
  role: string;
  roleNames?: Record<string, string>;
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
  const [providers, setProviders] = useState<string[]>([]);
  const [fields, setFields] = useState<{ name?: string; password?: string; code?: string }>({});

  useEffect(() => {
    // What the sign-in library says when a provider turned the person away is in the address it sends them back to.
    const code = /[?&]error=([a-z_]+)/.exec(window.location.href)?.[1];
    if (code)
      setError(
        code === "not_invited"
          ? t("join.googleNotInvited")
          : code === "email_not_verified"
            ? t("join.googleNotVerified")
            : code === "needs_password"
              ? t("join.googleNeedsPassword")
              : t("join.googleFailed"),
      );
    api<{ signInWith?: string[] }>("/setup").then(
      (r) => setProviders(r.signInWith ?? []),
      () => {},
    );
  }, []);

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

  /** Sends the person to Google; they come back to this page signed in, and joining is then the one step left. */
  async function withGoogle() {
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ url?: string }>("/auth/sign-in/social", {
        method: "POST",
        body: { provider: "google", callbackURL: `/#join/${id}`, errorCallbackURL: `/?join_error=1#join/${id}` },
      });
      if (!res.url) throw new Error(t("join.googleFailed"));
      window.location.assign(res.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("join.googleFailed"));
      setBusy(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!info) return;
    const found: typeof fields = {};
    if (needsCode) {
      if (!code.trim()) found.code = t("join.typeTheCode");
    } else if (!me) {
      if (!info.hasAccount && !name.trim()) found.name = t("join.typeYourName");
      if (!password) found.password = t("join.typeYourPassword");
      else if (!info.hasAccount && password.length < 12) found.password = t("join.atLeast12CharactersFew", { value: password.length });
    }
    setFields(found);
    if (Object.keys(found).length > 0) return;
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
          setError(t("join.enterYourNameAsYourTeam"));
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
          ? t("join.thatPasswordIsnTRightFor")
          : err instanceof Error
            ? err.message
            : t("join.somethingWentWrongTryAgain"),
      );
    } finally {
      setBusy(false);
    }
  }

  if (problem) {
    return (
      <>
        <ScreenHeader kicker={productName()} title={t("join.invitation")} />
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
              {t("join.goToSignIn")}
            </Button>
          </Actions>
        </Body>
      </>
    );
  }
  if (!info)
    return (
      <Body>
        <p>{t("join.openingYourInvitation")}</p>
      </Body>
    );

  const role = info.role
    .split(",")
    .map((r) => ROLE_NAMES()[r] ?? info.roleNames?.[r] ?? r)
    .join(", ");
  const otherAccount = me && me.user.email.toLowerCase() !== info.email.toLowerCase();
  return (
    <>
      <ScreenHeader
        kicker={info.inviterName ? t("join.invitedYou", { inviterName: info.inviterName }) : t("join.youReInvited")}
        title={t("join.join", { companyName: info.companyName })}
      />
      <Body>
        <Line label={t("join.yourEmail")} value={info.email} />
        <Line label={t("join.yourRole")} value={role} />
        {otherAccount ? (
          <>
            <Notice>{t("join.youReSignedInAsThis", { email: me.user.email, email2: info.email })}</Notice>
            <Actions>
              <Button
                onClick={async () => {
                  await api("/auth/sign-out", { method: "POST", body: {} }).catch(() => {});
                  forgetStart();
                  onDone();
                }}
              >
                {t("join.signOut")}
              </Button>
            </Actions>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            {error ? <Notice tone="error">{error}</Notice> : null}
            {!me && !needsCode && providers.includes("google") ? (
              <>
                <Actions>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void withGoogle()}>
                    {t("join.continueWithGoogle")}
                  </Button>
                </Actions>
                <p className="fc-lead">{t("join.orWithAPassword")}</p>
              </>
            ) : null}
            {needsCode ? (
              <TextField
                label={t("join.6DigitCodeFromYourAuthenticator")}
                value={code}
                onChange={setCode}
                inputMode="numeric"
                autoComplete="one-time-code"
                error={fields.code}
                required
              />
            ) : me ? (
              <p className="fc-lead">{t("join.youReSignedInWithThis", { companyName: info.companyName })}</p>
            ) : info.hasAccount ? (
              <>
                <p className="fc-lead">{t("join.youAlreadyHaveAFoodcostAccount", { product: productName() })}</p>
                <TextField
                  label={t("join.password")}
                  type="password"
                  value={password}
                  onChange={setPassword}
                  autoComplete="current-password"
                  error={fields.password}
                  required
                />
              </>
            ) : (
              <>
                <TextField
                  label={t("join.yourName")}
                  value={name}
                  onChange={setName}
                  autoComplete="name"
                  error={fields.name}
                  required
                  hint={t("join.asYourTeamKnowsYouFor")}
                />
                <TextField
                  label={t("join.chooseAPassword")}
                  type="password"
                  value={password}
                  onChange={setPassword}
                  autoComplete="new-password"
                  error={fields.password}
                  required
                  hint={t("join.atLeast12CharactersAFew")}
                />
              </>
            )}
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy
                  ? t("join.oneMoment")
                  : needsCode
                    ? t("join.checkCode")
                    : me || info.hasAccount
                      ? t("join.join", { companyName: info.companyName })
                      : t("join.createMyAccountAndJoin")}
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}
