import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";

const COUNTRIES = [
  { value: "BE", label: "Belgium", currency: "EUR" },
  { value: "NL", label: "Netherlands", currency: "EUR" },
  { value: "FR", label: "France", currency: "EUR" },
  { value: "DE", label: "Germany", currency: "EUR" },
  { value: "CA", label: "Canada", currency: "CAD" },
  { value: "US", label: "United States", currency: "USD" },
] as const;
type Country = (typeof COUNTRIES)[number]["value"];

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "company";

export function NewCompany({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [country, setCountry] = useState<Country>("BE");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Give your business a name.");
    setBusy(true);
    setError(null);
    try {
      const c = COUNTRIES.find((x) => x.value === country)!;
      const slug = `${slugify(name)}-${Math.random().toString(36).slice(2, 6)}`;
      const created = await api<{ id: string }>("/auth/organization/create", {
        method: "POST",
        body: { name: name.trim(), slug, country, currency: c.currency, pricesIncludeTax: country === "US" || country === "CA" ? 0 : 1 },
      });
      await api("/auth/organization/set-active", { method: "POST", body: { organizationId: created.id } });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker="Almost there" title="Your business" />
      <Body>
        <form onSubmit={submit} noValidate>
          <p className="fc-lead">Prices, recipes and staff belong to a business. You can add a second one later.</p>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <TextField label="Business name" value={name} onChange={setName} autoComplete="organization" required />
          <SelectField
            label="Country"
            value={country}
            onChange={setCountry}
            options={COUNTRIES.map(({ value, label }) => ({ value, label }))}
          />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? "One moment…" : "Start"}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
