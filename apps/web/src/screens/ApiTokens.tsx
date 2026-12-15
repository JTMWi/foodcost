import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, ButtonLink, Line, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { shortDate } from "../format.ts";
import en from "../locales/en/apiTokens.json";

const t = textsOf("web", en);

interface Token {
  id: string;
  name: string;
  scope: "read" | "write";
  prefix: string;
  owner: string | null;
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
}
type Expiry = "30" | "90" | "365" | "never";

const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : t("apiTokens.somethingWentWrongTryAgain"));

/**
 * Account > API tokens: tokens that let a script, spreadsheet or other app use
 * this business's data through /api/v1, with your role. Owners and admins also
 * see and revoke everyone else's.
 */
export function ApiTokens() {
  const [tokens, setTokens] = useState<Token[] | null>(null);
  const [everyone, setEveryone] = useState(false);
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"read" | "write">("read");
  const [expiry, setExpiry] = useState<Expiry>("90");
  const [made, setMade] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () =>
    api<{ tokens: Token[]; seesEveryone: boolean }>("/kitchen/api-tokens").then(
      (r) => {
        setTokens(r.tokens);
        setEveryone(r.seesEveryone);
      },
      (e) => setError(errorText(e)),
    );
  useEffect(() => {
    void load();
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy("create");
    setError(null);
    setField(null);
    setMade(null);
    try {
      const r = await api<Token & { token: string }>("/kitchen/api-tokens", {
        method: "POST",
        body: { name, scope, expiresInDays: expiry === "never" ? null : Number(expiry) },
      });
      setMade(r.token);
      setName("");
      await load();
    } catch (err) {
      setError(errorText(err));
      setField(err instanceof ApiError ? err.field : null);
    } finally {
      setBusy(null);
    }
  }
  async function revoke(token: Token) {
    setBusy(token.id);
    setError(null);
    try {
      await api(`/kitchen/api-tokens/${token.id}`, { method: "DELETE" });
      setMade(null);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }
  const sub = (token: Token) =>
    [
      token.scope === "write" ? t("apiTokens.mayReadAndChange") : t("apiTokens.mayOnlyRead"),
      everyone && token.owner ? token.owner : "",
      token.lastUsedAt ? t("apiTokens.lastUsed", { lastUsedAt: shortDate(token.lastUsedAt) }) : t("apiTokens.neverUsed"),
      token.expiresAt ? (token.expiresAt < Date.now() ? "expired" : `ends ${shortDate(token.expiresAt)}`) : t("apiTokens.neverEnds"),
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Body>
      <ButtonLink href="#account" variant="secondary">
        {t("apiTokens.backToYou")}
      </ButtonLink>
      <ScreenHeader kicker={t("apiTokens.account")} title={t("apiTokens.apiTokens")} />
      <p className="fc-lead">{t("apiTokens.aTokenLetsAScriptSpreadsheet")}</p>
      {error && !field && (
        <Notice tone="error" toast>
          {error}
        </Notice>
      )}
      {made && (
        <Notice>
          {t("apiTokens.copyThisTokenNowItWon")} <code>{t("apiTokens.authorizationBearer")}</code>.<code className="fc-token">{made}</code>
        </Notice>
      )}
      <form onSubmit={create}>
        <h2 className="fc-h2">{t("apiTokens.newToken")}</h2>
        <TextField
          label={t("apiTokens.name")}
          hint={t("apiTokens.whatWillUseItSuchAs")}
          value={name}
          onChange={setName}
          error={field === "name" ? error : null}
          required
        />
        <SelectField
          label={t("apiTokens.itMay")}
          value={scope}
          onChange={setScope}
          error={field === "scope" ? error : null}
          options={[
            { value: "read", label: t("apiTokens.onlyRead") },
            { value: "write", label: t("apiTokens.readAndChange") },
          ]}
        />
        <SelectField
          label={t("apiTokens.ends")}
          value={expiry}
          onChange={setExpiry}
          error={field === "expiresInDays" ? error : null}
          options={[
            { value: "30", label: t("apiTokens.after30Days") },
            { value: "90", label: t("apiTokens.after90Days") },
            { value: "365", label: t("apiTokens.afterAYear") },
            { value: "never", label: t("apiTokens.never") },
          ]}
        />
        <Actions>
          <Button type="submit" disabled={busy === "create" || !name.trim()}>
            {busy === "create" ? t("apiTokens.making") : t("apiTokens.makeToken")}
          </Button>
        </Actions>
      </form>
      <h2 className="fc-h2">{everyone ? t("apiTokens.tokensInThisBusiness") : t("apiTokens.yourTokens")}</h2>
      {tokens === null && !error ? <p>{t("apiTokens.loading")}</p> : null}
      {tokens?.length === 0 ? <p>{t("apiTokens.noTokensYet")}</p> : null}
      {tokens?.map((token) => (
        <Line
          key={token.id}
          label={`${token.name} (${token.prefix}…)`}
          sub={sub(token)}
          value={
            <a
              href="#account/api-tokens"
              onClick={(e) => {
                e.preventDefault();
                void revoke(token);
              }}
            >
              {busy === token.id ? t("apiTokens.revoking") : t("apiTokens.revoke")}
            </a>
          }
        />
      ))}
      <p className="fc-muted fc-gap">{t("apiTokens.forDevelopersTheApiIsDescribed")}</p>
      <a className="fc-tap" href="/api/v1/openapi.json">
        {t("apiTokens.apiV1OpenapiJson")}
      </a>
    </Body>
  );
}
