import { useState } from "react";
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

/** At the till: scan a guest's card, credit what they paid, give a reward, or sign a guest up. */
export function LoyaltyScan() {
  const [code, setCode] = useState<string | null>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [paid, setPaid] = useState("");
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [joining, setJoining] = useState(false);
  const [join, setJoin] = useState({ firstName: "", email: "", birthDate: "", agreed: false });
  const attempt = useAttemptId();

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
      await api("/kitchen/loyalty/redeem", { method: "POST", body: { code, rewardId: r.id } });
      await open(code);
      setMessage({ tone: "info", text: t("loyaltyScan.given", { name: r.name }) });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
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
