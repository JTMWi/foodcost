import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Check, FilterChips, Notice, ScreenHeader, TextField, copyText, dateLocale, textsOf } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/partners.json";

const t = textsOf("admin", en);

/** The words of each event and each state, as plain calls so the texts check can see them. */
const eventWords = (): Record<string, string> => ({
  "order.sent": t("partners.event.order.sent"),
  "order.ready": t("partners.event.order.ready"),
  "sale.closed": t("partners.event.sale.closed"),
  "cash.counted": t("partners.event.cash.counted"),
});
const stateWords = (): Record<string, string> => ({
  queued: t("partners.status.queued"),
  sent: t("partners.status.sent"),
  failed: t("partners.status.failed"),
});

interface Partner {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
}
interface Delivery {
  id: string;
  event: string;
  status: "queued" | "sent" | "failed";
  attempts: number;
  lastError: string | null;
  createdAt: number;
}
interface Listing {
  partners: Partner[];
  events: string[];
  ready: boolean;
}

/** Partners (ADR 0049, phase 1): the programs this business tells about what happens, their secrets, and the log of what was sent. */
export function PartnersScreen() {
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const load = () => api<Listing>("/kitchen/partners").then(setData, (e) => setError(errorText(e)));
  useEffect(() => {
    void load();
  }, []);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    try {
      const made = await api<{ partner: Partner; secret: string }>("/kitchen/partners", {
        method: "POST",
        body: { name, url, events: picked },
      });
      setSecret({ name: made.partner.name, value: made.secret });
      setSaved(t("partners.added"));
      setName("");
      setUrl("");
      setPicked([]);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("partners.backOffice")} title={t("partners.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {saved ? <Notice toast>{saved}</Notice> : null}
        <p className="fc-line__sub">{t("partners.intro")}</p>
        {data && !data.ready ? <Notice tone="error">{t("partners.noSeal")}</Notice> : null}
        {secret ? (
          <section>
            <h2 className="fc-h2">{t("partners.secretTitle", { name: secret.name })}</h2>
            <p>
              <code>{secret.value}</code>
            </p>
            <p className="fc-line__sub">{t("partners.secretHelp")}</p>
            <Actions>
              <Button
                variant="secondary"
                onClick={() => void copyText(secret.value).then((ok) => setSaved(ok ? t("partners.copied") : t("partners.copyFailed")))}
              >
                {t("partners.copySecret")}
              </Button>
              <Button variant="secondary" onClick={() => setSecret(null)}>
                {t("partners.hide")}
              </Button>
            </Actions>
          </section>
        ) : null}
        {data && data.partners.length === 0 ? <p>{t("partners.empty")}</p> : null}
        {(data?.partners ?? []).map((p) => (
          <PartnerCard key={p.id} partner={p} onChanged={load} onError={setError} onSaved={setSaved} onSecret={setSecret} />
        ))}
        {data?.ready ? (
          <form onSubmit={(e) => void add(e)}>
            <h2 className="fc-h2">{t("partners.add")}</h2>
            <TextField label={t("partners.name")} value={name} onChange={setName} />
            <TextField label={t("partners.url")} value={url} onChange={setUrl} hint={t("partners.urlHelp")} />
            <p className="fc-line__label">{t("partners.events")}</p>
            {data.events.map((ev) => (
              <Check
                key={ev}
                label={eventWords()[ev] ?? ev}
                checked={picked.includes(ev)}
                onChange={(on) => setPicked((cur) => (on ? [...cur, ev] : cur.filter((x) => x !== ev)))}
              />
            ))}
            <Button type="submit" disabled={!name.trim() || !url.trim() || picked.length === 0}>
              {t("partners.save")}
            </Button>
          </form>
        ) : null}
      </Body>
    </>
  );
}

function PartnerCard({
  partner,
  onChanged,
  onError,
  onSaved,
  onSecret,
}: {
  partner: Partner;
  onChanged: () => Promise<unknown>;
  onError: (m: string | null) => void;
  onSaved: (m: string | null) => void;
  onSecret: (s: { name: string; value: string }) => void;
}) {
  const [log, setLog] = useState<Delivery[] | null>(null);
  const run = async (fn: () => Promise<void>) => {
    onError(null);
    onSaved(null);
    try {
      await fn();
    } catch (e) {
      onError(errorText(e));
    }
  };
  const loadLog = () => api<Delivery[]>(`/kitchen/partners/${partner.id}/deliveries`).then(setLog);
  return (
    <section>
      <h2 className="fc-h2">{partner.name}</h2>
      <p className="fc-line__sub">{partner.url}</p>
      <p className="fc-line__sub">{partner.events.map((e) => eventWords()[e] ?? e).join(" · ")}</p>
      <FilterChips
        label={t("partners.status", { name: partner.name })}
        value={partner.enabled ? "on" : "off"}
        onChange={(v) =>
          void run(async () => {
            await api(`/kitchen/partners/${partner.id}`, { method: "PUT", body: { enabled: v === "on" } });
            onSaved(v === "on" ? t("partners.resumed", { name: partner.name }) : t("partners.paused", { name: partner.name }));
            await onChanged();
          })
        }
        options={[
          { value: "on", label: t("partners.on") },
          { value: "off", label: t("partners.off") },
        ]}
      />
      <Actions>
        <Button
          variant="secondary"
          onClick={() =>
            void run(async () => {
              await api(`/kitchen/partners/${partner.id}/test`, { method: "POST" });
              onSaved(t("partners.testQueued"));
            })
          }
        >
          {t("partners.test")}
        </Button>
        <Button variant="secondary" onClick={() => void run(() => loadLog())}>
          {t("partners.showLog")}
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            void run(async () => {
              const made = await api<{ secret: string }>(`/kitchen/partners/${partner.id}/secret`, { method: "POST" });
              onSecret({ name: partner.name, value: made.secret });
              onSaved(t("partners.newSecretDone"));
            })
          }
        >
          {t("partners.newSecret")}
        </Button>
        <Button
          variant="secondary"
          onClick={() =>
            void run(async () => {
              await api(`/kitchen/partners/${partner.id}`, { method: "DELETE" });
              onSaved(t("partners.removed", { name: partner.name }));
              await onChanged();
            })
          }
        >
          {t("partners.remove")}
        </Button>
      </Actions>
      {log ? (
        <>
          <h3 className="fc-h2">{t("partners.log")}</h3>
          {log.length === 0 ? <p>{t("partners.noLog")}</p> : null}
          <ul>
            {log.map((d) => (
              <li key={d.id}>
                {t("partners.logLine", {
                  event: d.event,
                  when: new Date(d.createdAt).toLocaleString(dateLocale()),
                  status: stateWords()[d.status] ?? d.status,
                })}
                {d.lastError && d.status !== "sent" ? ` · ${d.lastError}` : ""}{" "}
                {d.status === "failed" ? (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void run(async () => {
                        await api(`/kitchen/partners/${partner.id}/deliveries/${d.id}/retry`, { method: "POST" });
                        onSaved(t("partners.retried"));
                        await loadLog();
                      })
                    }
                  >
                    {t("partners.retry")}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
