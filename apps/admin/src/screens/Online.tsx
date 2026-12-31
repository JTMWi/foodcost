import { useEffect, useState } from "react";
import { EmptyState, Body, Button, FilterChips, Notice, ScreenHeader, TextField, copyText, dateLocale, textsOf } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/online.json";

const t = textsOf("admin", en);

interface Page {
  id: string;
  siteId: string;
  site: string;
  enabled: boolean;
  leadMinutes: number;
  path: string;
}
interface GuestOrder {
  id: string;
  name: string;
  phone: string | null;
  readyAt: number;
}

/** Online orders (ADR 0042): per site, the ordering page's switch, address and notice, and the latest orders guests sent. */
export function OnlineScreen() {
  const [pages, setPages] = useState<Page[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    api<Page[]>("/kitchen/online/pages").then(setPages, (e) => setError(errorText(e)));
  }, []);
  const replaceOne = (p: Page) => setPages((all) => (all ?? []).map((x) => (x.siteId === p.siteId ? p : x)));
  return (
    <>
      <ScreenHeader kicker={t("online.backOffice")} title={t("online.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {saved ? <Notice toast>{saved}</Notice> : null}
        <p className="fc-line__sub">{t("online.intro")}</p>
        {pages && pages.length === 0 ? <EmptyState>{t("online.empty")}</EmptyState> : null}
        {(pages ?? []).map((p) => (
          <SitePage key={p.siteId} page={p} onChange={replaceOne} onError={setError} onSaved={setSaved} />
        ))}
      </Body>
    </>
  );
}

function SitePage({
  page,
  onChange,
  onError,
  onSaved,
}: {
  page: Page;
  onChange: (p: Page) => void;
  onError: (m: string | null) => void;
  onSaved: (m: string | null) => void;
}) {
  const [lead, setLead] = useState(String(page.leadMinutes));
  const [orders, setOrders] = useState<GuestOrder[]>([]);
  useEffect(() => {
    api<GuestOrder[]>(`/kitchen/online/orders?siteId=${encodeURIComponent(page.siteId)}`).then(setOrders, () => setOrders([]));
  }, [page.siteId]);
  const address = `${window.location.origin}${page.path}`;
  async function put(body: object, message: string) {
    onError(null);
    onSaved(null);
    try {
      const p = await api<Page>(`/kitchen/online/pages/${page.siteId}`, { method: "PUT", body });
      onChange(p);
      setLead(String(p.leadMinutes));
      onSaved(message);
    } catch (e) {
      onError(errorText(e));
    }
  }
  async function replace() {
    onError(null);
    onSaved(null);
    try {
      onChange(await api<Page>(`/kitchen/online/pages/${page.siteId}/replace`, { method: "POST" }));
      onSaved(t("online.replaced"));
    } catch (e) {
      onError(errorText(e));
    }
  }
  return (
    <section>
      <h2 className="fc-h2">{page.site}</h2>
      <FilterChips
        label={t("online.status", { site: page.site })}
        value={page.enabled ? "on" : "off"}
        onChange={(v) =>
          void put({ enabled: v === "on" }, v === "on" ? t("online.pageOn", { site: page.site }) : t("online.pageOff", { site: page.site }))
        }
        options={[
          { value: "on", label: t("online.on") },
          { value: "off", label: t("online.off") },
        ]}
      />
      <p className="fc-line__label">{t("online.address")}</p>
      <p>{address}</p>
      <p className="fc-line__sub">{t("online.addressHelp")}</p>
      <Button
        variant="secondary"
        onClick={() => void copyText(address).then((ok) => onSaved(ok ? t("online.copied") : t("online.copyFailed")))}
      >
        {t("online.copy")}
      </Button>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void put({ leadMinutes: Number(lead) }, t("online.saved"));
        }}
      >
        <TextField label={t("online.lead")} inputMode="numeric" value={lead} onChange={setLead} hint={t("online.leadHelp")} />
        <Button type="submit" variant="secondary" disabled={lead === String(page.leadMinutes)}>
          {t("online.save")}
        </Button>
      </form>
      <Button variant="secondary" onClick={() => void replace()}>
        {t("online.replace")}
      </Button>
      <h3 className="fc-h2">{t("online.orders")}</h3>
      {orders.length === 0 ? (
        <p>{t("online.noOrders")}</p>
      ) : (
        <ul>
          {orders.map((o) => (
            <li key={o.id}>
              {t("online.order", { name: o.name, when: new Date(o.readyAt).toLocaleString(dateLocale()) })}
              {o.phone ? ` · ${t("online.phone", { phone: o.phone })}` : ""}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
