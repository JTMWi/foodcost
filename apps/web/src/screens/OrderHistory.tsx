import { useState } from "react";
import { Actions, Body, Button, Line, Notice, RecordGate, ScreenHeader, textsOf, useAttemptId, useRecord, dateLocale } from "@foodcost/ui";
import { api, booksOrders, errorText, sendsBack, stockOn } from "../api.ts";
import { useAtTill } from "../at-till.ts";
import en from "../locales/en/orderHistory.json";

const t = textsOf("web", en);

interface Order {
  id: string;
  at: number;
  name: string;
  qty: number;
  by: string | null;
  sentBackQty: number;
}

const time = (ms: number) => new Date(ms).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });

/** What was sold lately, and a guest sending a dish back (the same list the kitchen screen shows). No prices. */
export function OrderHistoryScreen({ role, go }: { role: string; go: (path: string) => void }) {
  const atTill = useAtTill();
  const [reload, setReload] = useState(0);
  const record = useRecord<Order[]>(() => api<Order[]>("/kitchen/orders/history?hours=12"), `orders-${reload}`);
  const [asking, setAsking] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const attempt = useAttemptId();

  async function send(o: Order) {
    setMessage(null);
    try {
      await api(`/kitchen/orders/${o.id}/sent-back`, {
        method: "POST",
        body: { qty: Math.min(1, o.qty - o.sentBackQty), eventId: attempt.idFor([o.id, o.sentBackQty]) },
      });
      attempt.settled();
      setAsking(null);
      setMessage({ tone: "info", text: t("orderHistory.done") });
      setReload((n) => n + 1);
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("orderHistory.kicker")} title={t("orderHistory.title")} />
      <Body>
        <p className="fc-line__sub">{t("orderHistory.intro")}</p>
        {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
        <RecordGate record={record}>
          {(orders) => (
            <>
              {orders!.length === 0 ? <p>{t("orderHistory.none")}</p> : null}
              {orders!.map((o) => {
                const left = o.qty - o.sentBackQty;
                return (
                  <div key={o.id}>
                    <Line
                      label={t("orderHistory.line", { qty: o.qty, name: o.name })}
                      sub={`${t("orderHistory.when", { time: time(o.at), who: o.by ?? t("orderHistory.someone") })}${
                        o.sentBackQty > 0 ? ` · ${t("orderHistory.sentBack", { count: o.sentBackQty })}` : ""
                      }`}
                      value=""
                    />
                    {sendsBack(role) ? (
                      left <= 1e-9 ? (
                        <p className="fc-line__sub">{t("orderHistory.allBack")}</p>
                      ) : asking === o.id ? (
                        <Actions>
                          <Button onClick={() => void send(o)}>{t("orderHistory.confirm")}</Button>
                          <Button variant="secondary" onClick={() => setAsking(null)}>
                            {t("orderHistory.cancel")}
                          </Button>
                        </Actions>
                      ) : (
                        <Actions>
                          <Button variant="secondary" label={t("orderHistory.markNamed", { name: o.name })} onClick={() => setAsking(o.id)}>
                            {t("orderHistory.markSentBack")}
                          </Button>
                        </Actions>
                      )
                    ) : null}
                  </div>
                );
              })}
            </>
          )}
        </RecordGate>
        <Actions>
          {stockOn() ? (
            <Button variant="secondary" onClick={() => go("stock")}>
              {t("orderHistory.back")}
            </Button>
          ) : booksOrders(role) && !atTill.all ? (
            // Without stock this list is the tab's first screen, so the way to a new order is here.
            <Button variant="secondary" onClick={() => go("stock/orders/new")}>
              {t("orderHistory.bookAnOrder")}
            </Button>
          ) : null}
        </Actions>
      </Body>
    </>
  );
}
