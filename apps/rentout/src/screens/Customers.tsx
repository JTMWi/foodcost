import { useEffect, useState } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  LinkLine,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextAreaField,
  TextField,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { api, type CustomerDetails, type CustomerLine } from "../api.ts";
import en from "../locales/en/customers.json";

const t = textsOf("rentout", en);

/** The customers by name. The contact details are not in the list: they are sealed and open one customer at a time. */
export function Customers({ mayWrite }: { mayWrite: boolean }) {
  const [archived, setArchived] = useState(false);
  const [search, setSearch] = useState("");
  const [list, setList] = useState<CustomerLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams({ ...(archived ? { archived: "1" } : {}), ...(search.trim() ? { search: search.trim() } : {}) });
    api<CustomerLine[]>(`/rental/customers?${q}`).then(setList, (e: unknown) => setError(e instanceof Error ? e.message : ""));
  }, [archived, search]);
  return (
    <>
      <ScreenHeader
        title={t("customers.title")}
        actionMenu={mayWrite ? <Button onClick={() => (window.location.hash = "customers/new")}>{t("customers.add")}</Button> : undefined}
      />
      <Body>
        <TextField label={t("customers.search")} value={search} onChange={setSearch} />
        {error ? <Notice tone="error">{error}</Notice> : null}
        {list && list.length === 0 ? <EmptyState>{t("customers.empty")}</EmptyState> : null}
        {list?.map((c) => {
          const sub = [c.kind === "business" ? t("customers.business") : null, c.archivedAt ? t("customers.archivedMark") : null]
            .filter(Boolean)
            .join(" · ");
          return mayWrite ? (
            <LinkLine key={c.id} href={`#customers/${c.id}`} label={c.name} value="" sub={sub} />
          ) : (
            <p key={c.id}>{sub ? `${c.name} · ${sub}` : c.name}</p>
          );
        })}
        <Actions>
          <Button variant="secondary" onClick={() => setArchived((a) => !a)}>
            {archived ? t("customers.hideArchived") : t("customers.showArchived")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** One customer. `id` null makes a new one. */
export function Customer({ id }: { id: string | null }) {
  const record = useRecord<CustomerDetails | null>(
    () => (id ? api<CustomerDetails>(`/rental/customers/${id}`) : Promise.resolve(null)),
    id ?? "new",
  );
  return (
    <>
      <ScreenHeader
        kicker={t("customers.title")}
        title={id ? t("customers.edit") : t("customers.add")}
        action={<a href="#customers">{t("customers.back")}</a>}
      />
      <Body>
        <RecordGate record={record}>{(v) => <CustomerForm customer={v} />}</RecordGate>
      </Body>
    </>
  );
}

function CustomerForm({ customer }: { customer: CustomerDetails | null }) {
  const [kind, setKind] = useState<"person" | "business">(customer?.kind ?? "person");
  const [name, setName] = useState(customer?.name ?? "");
  const [vat, setVat] = useState(customer?.vatNumber ?? "");
  const [email, setEmail] = useState(customer?.email ?? "");
  const [phone, setPhone] = useState(customer?.phone ?? "");
  const [address, setAddress] = useState(customer?.address ?? "");
  const [note, setNote] = useState(customer?.note ?? "");
  const [error, setError] = useState<{ message: string; field: string | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const at = (f: string) => (error?.field === f ? error.message : null);

  async function save() {
    setError(null);
    setSaved(false);
    const body = { kind, name, vatNumber: kind === "business" ? vat : "", email, phone, address, note };
    try {
      if (customer) {
        await api(`/rental/customers/${customer.id}`, { method: "PUT", body });
        setSaved(true);
      } else {
        const made = await api<{ id: string }>("/rental/customers", { method: "POST", body });
        window.location.hash = `customers/${made.id}`;
      }
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "", field: (e as { field?: string }).field ?? null });
    }
  }
  async function archive() {
    if (!customer) return;
    try {
      await api(`/rental/customers/${customer.id}/${customer.archivedAt ? "restore" : "archive"}`, { method: "POST", body: {} });
      window.location.hash = "customers";
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "", field: null });
    }
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <SelectField<"person" | "business">
          label={t("customers.kind")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "person", label: t("customers.kindPerson") },
            { value: "business", label: t("customers.kindBusiness") },
          ]}
        />
        <TextField label={t("customers.name")} value={name} onChange={setName} error={at("name")} />
        {kind === "business" ? <TextField label={t("customers.vat")} value={vat} onChange={setVat} error={at("vatNumber")} /> : null}
        <TextField
          label={t("customers.email")}
          type="email"
          value={email}
          onChange={setEmail}
          error={at("email")}
          hint={t("customers.sealedHint")}
        />
        <TextField label={t("customers.phone")} type="tel" value={phone} onChange={setPhone} error={at("phone")} />
        <TextAreaField label={t("customers.address")} value={address} onChange={setAddress} error={at("address")} />
        <TextAreaField label={t("customers.note")} value={note} onChange={setNote} hint={t("customers.noteHint")} error={at("note")} />
        {error && !error.field ? <Notice tone="error">{error.message}</Notice> : null}
        {saved ? <Notice tone="info">{t("customers.saved")}</Notice> : null}
        <Actions>
          <Button type="submit">{t("customers.save")}</Button>
        </Actions>
      </form>
      {customer ? (
        <Actions>
          <Button variant="secondary" onClick={() => void archive()}>
            {customer.archivedAt ? t("customers.restore") : t("customers.archive")}
          </Button>
        </Actions>
      ) : null}
    </>
  );
}
