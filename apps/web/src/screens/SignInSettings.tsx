import { useMemo, useRef, useState, type FormEvent } from "react";
import qrcode from "qrcode-generator";
import {
  Actions,
  Body,
  Button,
  Notice,
  ScreenHeader,
  TextField,
  copyText,
  downloadText,
  productName,
  selectContents,
  textsOf,
} from "@foodcost/ui";
import { api, ApiError, type Me } from "../api.ts";
import en from "../locales/en/signInSettings.json";

const t = textsOf("web", en);

/** Better Auth's codes in plain words; the field the message belongs to. */
function explain(err: unknown, passwordField = "current"): { field: string; message: string } {
  const code = err instanceof ApiError ? err.code : null;
  if (code === "INVALID_PASSWORD") return { field: passwordField, message: t("signInSettings.thatIsnTYourCurrentPassword") };
  if (code === "PASSWORD_TOO_SHORT") return { field: "next", message: t("signInSettings.useAtLeast12CharactersA") };
  if (code === "PASSWORD_TOO_LONG") return { field: "next", message: t("signInSettings.useAtMost128Characters") };
  if (code === "PASSWORD_COMPROMISED") return { field: "next", message: t("signInSettings.thisPasswordShowsUpInLeaked") };
  if (code === "INVALID_CODE") return { field: "code", message: t("signInSettings.thatCodeDidnTMatchCheck", { product: productName() }) };
  if (err instanceof ApiError && err.status === 429) return { field: "form", message: t("signInSettings.tooManyTriesWaitAMinute") };
  return { field: "form", message: err instanceof Error ? err.message : t("signInSettings.somethingWentWrongTryAgain") };
}

/** You > Password: change it, and sign out every other phone and computer. */
export function PasswordScreen({ go }: { go: (path: string) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!current) errs.current = t("signInSettings.typeThePasswordYouUseNow");
    if (next.length < 12) errs.next = t("signInSettings.useAtLeast12CharactersA");
    else if (next === current) errs.next = t("signInSettings.chooseAPasswordThatSDifferent");
    if (!errs.next && again !== next) errs.again = t("signInSettings.thisDoesnTMatchTheNew");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next, revokeOtherSessions: true },
      });
      setDone(true);
      setCurrent("");
      setNext("");
      setAgain("");
    } catch (err) {
      const { field, message } = explain(err);
      setErrors({ [field]: message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("signInSettings.you")} title={t("signInSettings.changePassword")} />
      <Body>
        {done ? (
          <>
            <Notice>{t("signInSettings.yourPasswordIsChangedOtherPhones")}</Notice>
            <Actions>
              <Button onClick={() => go("account")}>{t("signInSettings.done")}</Button>
            </Actions>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            {errors.form ? (
              <Notice tone="error" toast>
                {errors.form}
              </Notice>
            ) : null}
            <TextField
              label={t("signInSettings.currentPassword")}
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={setCurrent}
              error={errors.current}
            />
            <TextField
              label={t("signInSettings.newPassword")}
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={setNext}
              error={errors.next}
              hint={t("signInSettings.atLeast12Characters")}
            />
            <TextField
              label={t("signInSettings.newPasswordAgain")}
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={setAgain}
              error={errors.again}
            />
            <p className="fc-lead">{t("signInSettings.changingItSignsYouOutOn")}</p>
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy ? t("signInSettings.changing") : t("signInSettings.changePassword")}
              </Button>
              <Button variant="secondary" onClick={() => go("account")}>
                {t("signInSettings.cancel")}
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}

/** The set-up link as a QR code, drawn as one SVG path (no inline styles, so the CSP allows it). */
function QrCode({ text }: { text: string }) {
  const { size, d } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let path = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { size: n + 8, d: path };
  }, [text]);
  return (
    <svg
      className="fc-qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={t("signInSettings.qrCodeToScanWithYour")}
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** The backup codes, once: to copy (also on plain http, where browsers have no clipboard) or to save as a file. */
export function BackupCodes({ codes }: { codes: string[] }) {
  const list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState<string | null>(null);
  async function copy() {
    if (await copyText(codes.join("\n"))) return setSaid(t("signInSettings.theCodesAreCopied"));
    // This browser won't copy here: the codes are selected, so the usual copy shortcut or a long press takes them.
    selectContents(list.current);
    setSaid(t("signInSettings.couldntCopySelected"));
  }
  return (
    <div className="fc-callout">
      <p>
        <strong>{t("signInSettings.backupCodes")}</strong> {t("signInSettings.ifYouLoseYourPhoneEach")}
      </p>
      <ul className="fc-backup-codes" ref={list}>
        {codes.map((c) => (
          <li key={c} className="fc-code">
            {c}
          </li>
        ))}
      </ul>
      {said ? <Notice toast>{said}</Notice> : null}
      <Actions>
        <Button variant="secondary" onClick={() => void copy()}>
          {t("signInSettings.copyTheCodes")}
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            downloadText(t("signInSettings.codesFileName", { product: productName() }), `${codes.join("\n")}\n`);
            setSaid(t("signInSettings.theCodesAreDownloaded"));
          }}
        >
          {t("signInSettings.downloadTheCodes")}
        </Button>
      </Actions>
    </div>
  );
}

type Step = { kind: "idle" } | { kind: "scan"; uri: string; codes: string[] } | { kind: "codes"; codes: string[]; title: string };

/** You > Two-step sign-in: turn it on with an authenticator app, make new backup codes, or turn it off. */
export function TwoStepScreen({ me, onChanged, go }: { me: Me; onChanged: () => void; go: (path: string) => void }) {
  const on = me.user.twoFactorEnabled;
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setErrors({});
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      const { field, message } = explain(err, "password");
      setErrors({ [field]: message });
    } finally {
      setBusy(null);
    }
  };
  const needPassword = () => {
    if (password) return false;
    setErrors({ password: t("signInSettings.typeYourPasswordFirst") });
    return true;
  };
  const start = () => {
    if (!needPassword())
      void act("start", async () => {
        const r = await api<{ totpURI: string; backupCodes: string[] }>("/auth/two-factor/enable", { method: "POST", body: { password } });
        setPassword("");
        setStep({ kind: "scan", uri: r.totpURI, codes: r.backupCodes });
      });
  };
  const confirm = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind !== "scan") return;
    const clean = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(clean)) return setErrors({ code: "Type the 6 numbers the app shows." });
    void act("confirm", async () => {
      await api("/auth/two-factor/verify-totp", { method: "POST", body: { code: clean } });
      setCode("");
      setStep({ kind: "codes", codes: step.codes, title: t("signInSettings.twoStepSignInIsOn") });
      onChanged();
    });
  };
  const newCodes = () => {
    if (!needPassword())
      void act("codes", async () => {
        const r = await api<{ backupCodes: string[] }>("/auth/two-factor/generate-backup-codes", { method: "POST", body: { password } });
        setPassword("");
        setStep({ kind: "codes", codes: r.backupCodes, title: t("signInSettings.newBackupCodes") });
      });
  };
  const turnOff = () => {
    if (!needPassword())
      void act("off", async () => {
        await api("/auth/two-factor/disable", { method: "POST", body: { password } });
        setPassword("");
        setNotice(t("signInSettings.twoStepSignInIsOff"));
        onChanged();
      });
  };

  const secret = step.kind === "scan" ? (new URL(step.uri).searchParams.get("secret") ?? "") : "";
  return (
    <>
      <ScreenHeader kicker={t("signInSettings.you")} title={t("signInSettings.twoStepSignIn")} />
      <Body>
        {errors.form ? (
          <Notice tone="error" toast>
            {errors.form}
          </Notice>
        ) : null}
        {notice ? <Notice toast>{notice}</Notice> : null}
        {step.kind === "scan" ? (
          <form onSubmit={confirm} noValidate>
            <p className="fc-lead">{t("signInSettings.1OpenAnAuthenticatorAppOn")}</p>
            <QrCode text={step.uri} />
            <p className="fc-line__sub">{t("signInSettings.canTScanAddAnAccount")}</p>
            <p className="fc-code fc-code--wrap">{secret.replace(/(.{4})/g, "$1 ").trim()}</p>
            <p className="fc-lead">{t("signInSettings.2TypeThe6NumbersThe", { product: productName() })}</p>
            <TextField
              label={t("signInSettings.codeFromTheApp")}
              value={code}
              onChange={setCode}
              inputMode="numeric"
              autoComplete="one-time-code"
              error={errors.code}
            />
            <Actions>
              <Button type="submit" disabled={busy !== null}>
                {busy === "confirm" ? t("signInSettings.checking") : t("signInSettings.turnOnTwoStepSignIn")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setStep({ kind: "idle" });
                  setCode("");
                }}
              >
                {t("signInSettings.cancel")}
              </Button>
            </Actions>
          </form>
        ) : step.kind === "codes" ? (
          <>
            <Notice>{t("signInSettings.fromNowOnSigningInAsks", { title: step.title })}</Notice>
            <BackupCodes codes={step.codes} />
            <Actions>
              <Button
                onClick={() => {
                  setStep({ kind: "idle" });
                  go("account");
                }}
              >
                {t("signInSettings.iVeSavedThem")}
              </Button>
            </Actions>
          </>
        ) : (
          <>
            <p className="fc-lead">{on ? t("signInSettings.twoStepSignInIsOn2") : t("signInSettings.withTwoStepSignInSomeone")}</p>
            <TextField
              label={t("signInSettings.yourPassword")}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
              error={errors.password}
              hint={t("signInSettings.neededToChangeTwoStepSign")}
            />
            <Actions>
              {on ? (
                <>
                  <Button variant="secondary" disabled={busy !== null} onClick={newCodes}>
                    {busy === "codes" ? t("signInSettings.makingCodes") : t("signInSettings.makeNewBackupCodes")}
                  </Button>
                  <Button variant="secondary" disabled={busy !== null} onClick={turnOff}>
                    {busy === "off" ? t("signInSettings.turningOff") : t("signInSettings.turnOffTwoStepSignIn")}
                  </Button>
                </>
              ) : (
                <Button disabled={busy !== null} onClick={start}>
                  {busy === "start" ? t("signInSettings.starting") : t("signInSettings.setUpTwoStepSignIn")}
                </Button>
              )}
              <Button variant="secondary" onClick={() => go("account")}>
                {t("signInSettings.back")}
              </Button>
            </Actions>
          </>
        )}
      </Body>
    </>
  );
}
