import { useEffect, useState, type FormEvent } from "react";
import { EmptyState, Actions, Button, FilterChips, TextField, copyText, dateLocale, textsOf } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/partners.json";

const t = textsOf("admin", en);

interface Key {
  id: string;
  siteId: string;
  label: string;
  lastChars: string;
  ordersPerHour: number;
  linesMax: number;
  aheadDays: number;
  lastUsedAt: number | null;
  revoked: boolean;
}
interface Listing {
  tokens: Key[];
  limits: Record<"ordersPerHour" | "linesMax" | "aheadDays", { start: number; most: number }>;
}
interface Site {
  id: string;
  name: string;
}

/**
 * The keys of one partner (ADR 0049, phase 5): each puts orders in the kitchen of one site, within its own limits. The token is shown
 * once, right after it is made; only the last four characters are listed afterwards.
 */
export function PartnerKeys({ partnerId, onError }: { partnerId: string; onError: (m: string | null) => void }) {
  const [list, setList] = useState<Listing | null>(null);
  const [sites, setSites] = useState<Site[]>([]);
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [siteId, setSiteId] = useState("");
  const [limits, setLimits] = useState({ ordersPerHour: "", linesMax: "", aheadDays: "" });
  const [shown, setShown] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = () => api<Listing>(`/kitchen/partners/${partnerId}/tokens`).then(setList);
  useEffect(() => {
    if (!open) return;
    void load().catch((e) => onError(errorText(e)));
    void api<Site[]>("/kitchen/sites").then((s) => {
      setSites(s);
      setSiteId((cur) => cur || s[0]?.id || "");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load and onError are the screen's own and change with every draw
  }, [open, partnerId]);

  const num = (v: string): number | undefined => (v.trim() === "" ? undefined : Number(v));
  const make = async (e: FormEvent) => {
    e.preventDefault();
    onError(null);
    try {
      const made = await api<{ token: string }>(`/kitchen/partners/${partnerId}/tokens`, {
        method: "POST",
        body: {
          siteId,
          label,
          ordersPerHour: num(limits.ordersPerHour),
          linesMax: num(limits.linesMax),
          aheadDays: num(limits.aheadDays),
        },
      });
      setShown(made.token);
      setNote(t("partners.keyMade"));
      setLabel("");
      setLimits({ ordersPerHour: "", linesMax: "", aheadDays: "" });
      await load();
    } catch (err) {
      onError(errorText(err));
    }
  };

  if (!open)
    return (
      <Actions>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t("partners.keys")}
        </Button>
      </Actions>
    );
  const siteName = (id: string) => sites.find((s) => s.id === id)?.name ?? "";
  return (
    <section>
      <h3 className="fc-h2">{t("partners.keysTitle")}</h3>
      <p className="fc-line__sub">{t("partners.keysHelp")}</p>
      {note ? <p role="status">{note}</p> : null}
      {shown ? (
        <>
          <p>
            <code>{shown}</code>
          </p>
          <p className="fc-line__sub">{t("partners.keyShownOnce")}</p>
          <Actions>
            <Button
              variant="secondary"
              onClick={() => void copyText(shown).then((ok) => setNote(ok ? t("partners.keyCopied") : t("partners.copyFailed")))}
            >
              {t("partners.keyCopy")}
            </Button>
            <Button variant="secondary" onClick={() => setShown(null)}>
              {t("partners.hide")}
            </Button>
          </Actions>
        </>
      ) : null}
      {list && list.tokens.filter((k) => !k.revoked).length === 0 ? <EmptyState>{t("partners.noKeys")}</EmptyState> : null}
      <ul>
        {(list?.tokens ?? [])
          .filter((k) => !k.revoked)
          .map((k) => (
            <li key={k.id}>
              {t("partners.keyLine", {
                label: k.label,
                site: siteName(k.siteId),
                chars: k.lastChars,
                orders: k.ordersPerHour,
                lines: k.linesMax,
                days: k.aheadDays,
              })}
              {k.lastUsedAt
                ? ` · ${t("partners.keyUsed", { when: new Date(k.lastUsedAt).toLocaleString(dateLocale()) })}`
                : ` · ${t("partners.keyUnused")}`}{" "}
              <Button
                variant="secondary"
                onClick={() =>
                  void api(`/kitchen/partners/${partnerId}/tokens/${k.id}`, { method: "DELETE" })
                    .then(() => {
                      setNote(t("partners.keyRevoked", { label: k.label }));
                      return load();
                    })
                    .catch((err) => onError(errorText(err)))
                }
              >
                {t("partners.keyRevoke")}
              </Button>
            </li>
          ))}
      </ul>
      <form onSubmit={(e) => void make(e)}>
        <TextField label={t("partners.keyName")} value={label} onChange={setLabel} />
        {sites.length > 1 ? (
          <FilterChips
            label={t("partners.keySite")}
            value={siteId}
            onChange={setSiteId}
            options={sites.map((s) => ({ value: s.id, label: s.name }))}
          />
        ) : null}
        <TextField
          label={t("partners.keyOrders")}
          value={limits.ordersPerHour}
          inputMode="numeric"
          hint={
            list ? t("partners.keyLimitHint", { start: list.limits.ordersPerHour.start, most: list.limits.ordersPerHour.most }) : undefined
          }
          onChange={(v) => setLimits((l) => ({ ...l, ordersPerHour: v }))}
        />
        <TextField
          label={t("partners.keyLines")}
          value={limits.linesMax}
          inputMode="numeric"
          hint={list ? t("partners.keyLimitHint", { start: list.limits.linesMax.start, most: list.limits.linesMax.most }) : undefined}
          onChange={(v) => setLimits((l) => ({ ...l, linesMax: v }))}
        />
        <TextField
          label={t("partners.keyDays")}
          value={limits.aheadDays}
          inputMode="numeric"
          hint={list ? t("partners.keyLimitHint", { start: list.limits.aheadDays.start, most: list.limits.aheadDays.most }) : undefined}
          onChange={(v) => setLimits((l) => ({ ...l, aheadDays: v }))}
        />
        <Button type="submit" variant="secondary" disabled={!label.trim() || !siteId}>
          {t("partners.keyMake")}
        </Button>
      </form>
    </section>
  );
}
