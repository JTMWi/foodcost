import { useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, TextField, textsOf, useAttemptId } from "@foodcost/ui";
import { BarcodeInput } from "./Scanner.tsx";
import { api, errorText } from "../api.ts";
import { parseNumber } from "../format.ts";
import en from "../locales/en/loyaltyScan.json";

const t = textsOf("web", en);

interface Reward {
  id: string;
  name: string;
  cost: number;
  unit: "points" | "stamps";
  affordable: boolean;
}
interface Card {
  firstName: string | null;
  balance: { points: number; stamps: number };
  rewards: Reward[];
  /** The points on offer for the guest's birthday, or null (no reward, not their birthday time, or already given this year). */
  birthday: { points: number } | null;
}

/** A big reward the guest has to confirm on their own card page before it is given (L4). */
interface Waiting {
  askId: string;
  rewardId: string;
  name: string;
  state: "waiting" | "confirmed" | "declined" | "cancelled" | "used";
  expired: boolean;
}

/** What to tell the staff member about an ask, one text per state. */
const askText = (w: Waiting): string => {
  if (w.expired) return t("loyaltyScan.askExpired");
  if (w.state === "waiting") return t("loyaltyScan.ask_waiting");
  if (w.state === "confirmed") return t("loyaltyScan.ask_confirmed");
  if (w.state === "declined") return t("loyaltyScan.ask_declined");
  if (w.state === "used") return t("loyaltyScan.ask_used");
  return t("loyaltyScan.ask_cancelled");
};

/** At the till: scan a guest's card, credit what they paid, give a reward, or sign a guest up. */
export function LoyaltyScan() {
  const [code, setCode] = useState<string | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [paid, setPaid] = useState("");
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [joining, setJoining] = useState(false);
  const [join, setJoin] = useState({ firstName: "", email: "", birthDate: "", agreed: false });
  const attempt = useAttemptId();
  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const askId = waiting?.askId ?? null;
  const askState = waiting?.state ?? null;

  // While a big reward waits for the guest, look at its state every few seconds.
  useEffect(() => {
    if (!askId || askState !== "waiting") return;
    const timer = setInterval(() => {
      void api<{ state: Waiting["state"]; expired: boolean }>(`/kitchen/loyalty/asks/${encodeURIComponent(askId)}`)
        .then((a) => setWaiting((w) => (w && w.askId === askId ? { ...w, state: a.state, expired: a.expired } : w)))
        .catch(() => undefined);
    }, 3000);
    return () => clearInterval(timer);
  }, [askId, askState]);

  async function open(c: string) {
    setMessage(null);
    try {
      setCard(await api<Card>(`/kitchen/loyalty/card?code=${encodeURIComponent(c)}`));
      setCode(c);
      setPaid("");
    } catch (e) {
      setCard(null);
      setCode(null);
      setMessage({ tone: "error", text: errorText(e) });
    }
  }
  async function credit() {
    const euros = parseNumber(paid);
    if (!code || euros === null || euros <= 0) return setMessage({ tone: "error", text: t("loyaltyScan.badAmount") });
    const totalCents = Math.round(euros * 100);
    try {
      const r = await api<{ points: number; stamps: number; again: boolean; balance: Card["balance"] }>("/kitchen/loyalty/credit", {
        method: "POST",
        body: { code, totalCents, saleId: attempt.idFor([code, totalCents]) },
      });
      attempt.settled();
      setCard(await api<Card>(`/kitchen/loyalty/card?code=${encodeURIComponent(code)}`));
      setPaid("");
      setMessage({
        tone: "info",
        text: r.again ? t("loyaltyScan.creditedAgain") : t("loyaltyScan.credited", { points: r.points, stamps: r.stamps }),
      });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }
  async function give(r: Reward) {
    if (!code) return;
    try {
      const answer = await api<{ waiting?: { ask: { id: string; state: Waiting["state"] } } }>("/kitchen/loyalty/redeem", {
        method: "POST",
        body: { code, rewardId: r.id },
      });
      if (answer.waiting) {
        setWaiting({ askId: answer.waiting.ask.id, rewardId: r.id, name: r.name, state: answer.waiting.ask.state, expired: false });
        return setMessage(null);
      }
      await open(code);
      setMessage({ tone: "info", text: t("loyaltyScan.given", { name: r.name }) });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }
  /** The guest said yes on their own page: now the reward is taken from the balance. */
  async function giveConfirmed() {
    if (!code || !waiting) return;
    try {
      await api("/kitchen/loyalty/redeem", { method: "POST", body: { code, rewardId: waiting.rewardId, askId: waiting.askId } });
      const name = waiting.name;
      setWaiting(null);
      await open(code);
      setMessage({ tone: "info", text: t("loyaltyScan.given", { name }) });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }
  async function dropAsk() {
    const id = waiting?.askId;
    setWaiting(null);
    if (id) await api(`/kitchen/loyalty/asks/${encodeURIComponent(id)}/cancel`, { method: "POST", body: {} }).catch(() => undefined);
  }
  async function birthday() {
    if (!code) return;
    try {
      await api("/kitchen/loyalty/birthday", { method: "POST", body: { code } });
      await open(code);
      setMessage({ tone: "info", text: t("loyaltyScan.birthdayGiven") });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }
  async function makeCard() {
    try {
      const made = await api<{ code: string }>("/kitchen/loyalty/guests", {
        method: "POST",
        body: { firstName: join.firstName, email: join.email, birthDate: join.birthDate, points: join.agreed, promotions: false },
      });
      setJoining(false);
      setJoin({ firstName: "", email: "", birthDate: "", agreed: false });
      await open(made.code);
      setMessage({ tone: "info", text: t("loyaltyScan.joined", { code: made.code }) });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("loyaltyScan.kicker")} title={t("loyaltyScan.title")} />
      <Body>
        {message ? (
          <Notice tone={message.tone} toast>
            {message.text}
          </Notice>
        ) : null}
        {joining ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void makeCard();
            }}
          >
            <h2 className="fc-h2">{t("loyaltyScan.joinTitle")}</h2>
            <p className="fc-line__sub">{t("loyaltyScan.joinIntro")}</p>
            <TextField label={t("loyaltyScan.firstName")} value={join.firstName} onChange={(v) => setJoin({ ...join, firstName: v })} />
            <TextField label={t("loyaltyScan.email")} type="email" value={join.email} onChange={(v) => setJoin({ ...join, email: v })} />
            <TextField
              label={t("loyaltyScan.birthDate")}
              type="date"
              value={join.birthDate}
              onChange={(v) => setJoin({ ...join, birthDate: v })}
            />
            <label className="fc-check">
              <input type="checkbox" checked={join.agreed} onChange={(e) => setJoin({ ...join, agreed: e.target.checked })} />
              {t("loyaltyScan.agree")}
            </label>
            <Actions>
              <Button type="submit" disabled={!join.agreed}>
                {t("loyaltyScan.join")}
              </Button>
              <Button variant="secondary" onClick={() => setJoining(false)}>
                {t("loyaltyScan.another")}
              </Button>
            </Actions>
          </form>
        ) : !card ? (
          <>
            <p className="fc-line__sub">{t("loyaltyScan.intro")}</p>
            <BarcodeInput label={t("loyaltyScan.scanLabel")} onCode={(c) => void open(c)} autoFocus />
            <Actions>
              <Button variant="secondary" onClick={() => setJoining(true)}>
                {t("loyaltyScan.start")}
              </Button>
            </Actions>
          </>
        ) : (
          <>
            <Line
              label={card.firstName ? t("loyaltyScan.guest", { name: card.firstName }) : t("loyaltyScan.guestNoName")}
              sub={t("loyaltyScan.balance", card.balance)}
              value=""
            />
            <TextField label={t("loyaltyScan.paid")} hint={t("loyaltyScan.paidHint")} inputMode="decimal" value={paid} onChange={setPaid} />
            <Actions>
              <Button onClick={() => void credit()}>{t("loyaltyScan.credit")}</Button>
            </Actions>
            {card.birthday ? (
              <Line
                label={t("loyaltyScan.birthday")}
                sub={t("loyaltyScan.birthdayPoints", { points: card.birthday.points })}
                value={
                  <Button variant="secondary" onClick={() => void birthday()}>
                    {t("loyaltyScan.birthdayGive")}
                  </Button>
                }
              />
            ) : null}
            {waiting ? (
              <Line
                label={t("loyaltyScan.askTitle", { name: waiting.name })}
                sub={askText(waiting)}
                value={
                  <>
                    {waiting.state === "confirmed" && !waiting.expired ? (
                      <Button onClick={() => void giveConfirmed()}>{t("loyaltyScan.give", { name: waiting.name })}</Button>
                    ) : null}
                    <Button variant="secondary" onClick={() => void dropAsk()}>
                      {waiting.state === "waiting" && !waiting.expired ? t("loyaltyScan.askCancel") : t("loyaltyScan.askClose")}
                    </Button>
                  </>
                }
              />
            ) : null}
            <h2 className="fc-h2">{t("loyaltyScan.rewards")}</h2>
            {card.rewards.length ? (
              card.rewards.map((r) => (
                <Line
                  key={r.id}
                  label={r.name}
                  sub={
                    r.unit === "stamps"
                      ? t("loyaltyScan.rewardCost_stamps", { cost: r.cost })
                      : t("loyaltyScan.rewardCost_points", { cost: r.cost })
                  }
                  value={
                    <Button variant="secondary" disabled={!r.affordable} onClick={() => void give(r)}>
                      {r.affordable ? t("loyaltyScan.give", { name: r.name }) : t("loyaltyScan.tooFew")}
                    </Button>
                  }
                />
              ))
            ) : (
              <p className="fc-line__sub">{t("loyaltyScan.noRewards")}</p>
            )}
            <Actions>
              <Button
                variant="secondary"
                onClick={() => {
                  setCard(null);
                  setCode(null);
                  setMessage(null);
                  void dropAsk();
                }}
              >
                {t("loyaltyScan.another")}
              </Button>
            </Actions>
          </>
        )}
      </Body>
    </>
  );
}
