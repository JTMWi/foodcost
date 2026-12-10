import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { shortDate } from "../format.ts";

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

const errorText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong. Try again.");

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
  async function revoke(t: Token) {
    setBusy(t.id);
    setError(null);
    try {
      await api(`/kitchen/api-tokens/${t.id}`, { method: "DELETE" });
      setMade(null);
      await load();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }
  const sub = (t: Token) =>
    [
      t.scope === "write" ? "may read and change" : "may only read",
      everyone && t.owner ? t.owner : "",
      t.lastUsedAt ? `last used ${shortDate(t.lastUsedAt)}` : "never used",
      t.expiresAt ? (t.expiresAt < Date.now() ? "expired" : `ends ${shortDate(t.expiresAt)}`) : "never ends",
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <Body>
      <ScreenHeader kicker="Account" title="API tokens" />
      <p className="fc-lead">
        A token lets a script, spreadsheet or other app use this business's prices, recipes, menu and stock through the API, with your role:
        what you can't see in the app, it can't either. Backups and keys stay in the app.
      </p>
      {error && !field && <Notice tone="error">{error}</Notice>}
      {made && (
        <Notice>
          Copy this token now; it won't be shown again. Send it as <code>Authorization: Bearer …</code>.
          <code className="fc-token">{made}</code>
        </Notice>
      )}
      <form onSubmit={create}>
        <h2 className="fc-h2">New token</h2>
        <TextField
          label="Name"
          hint="What will use it, such as “Stock spreadsheet”."
          value={name}
          onChange={setName}
          error={field === "name" ? error : null}
          required
        />
        <SelectField
          label="It may"
          value={scope}
          onChange={setScope}
          error={field === "scope" ? error : null}
          options={[
            { value: "read", label: "Only read" },
            { value: "write", label: "Read and change" },
          ]}
        />
        <SelectField
          label="Ends"
          value={expiry}
          onChange={setExpiry}
          error={field === "expiresInDays" ? error : null}
          options={[
            { value: "30", label: "After 30 days" },
            { value: "90", label: "After 90 days" },
            { value: "365", label: "After a year" },
            { value: "never", label: "Never" },
          ]}
        />
        <Actions>
          <Button type="submit" disabled={busy === "create" || !name.trim()}>
            {busy === "create" ? "Making…" : "Make token"}
          </Button>
        </Actions>
      </form>
      <h2 className="fc-h2">{everyone ? "Tokens in this business" : "Your tokens"}</h2>
      {tokens === null && !error ? <p>Loading…</p> : null}
      {tokens?.length === 0 ? <p>No tokens yet.</p> : null}
      {tokens?.map((t) => (
        <Line
          key={t.id}
          label={`${t.name} (${t.prefix}…)`}
          sub={sub(t)}
          value={
            <a
              href="#account/api-tokens"
              onClick={(e) => {
                e.preventDefault();
                void revoke(t);
              }}
            >
              {busy === t.id ? "Revoking…" : "Revoke"}
            </a>
          }
        />
      ))}
      <p className="fc-muted fc-gap">
        For developers: the API is described at <a href="/api/v1/openapi.json">/api/v1/openapi.json</a>.
      </p>
    </Body>
  );
}
