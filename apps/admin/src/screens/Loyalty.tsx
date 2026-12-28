import { useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  copyText,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextAreaField,
  TextField,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/loyalty.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("loyalty.failed"));

type Mode = "off" | "optional" | "required";
interface Program {
  earnBasis: "euro" | "item" | "purchase";
  pointsPerUnit: number;
  stampsOn: boolean;
  stampMinCents: number;
  stampGoal: number;
  expireMonths: number;
  firstNameMode: Mode;
  emailMode: Mode;
  birthDateMode: Mode;
  shareSites: boolean;
  birthdayPoints: number;
  confirmFrom: number;
}
interface Reward {
  id: string;
  name: string;
  kind: "item" | "percent";
  menuItemId: string | null;
  percent: number | null;
  cost: number;
  unit: "points" | "stamps";
  active: boolean;
}
interface Loaded {
  program: Program;
  rewards: Reward[];
}
interface Dish {
  id: string;
  name: string;
}

const modeOptions = () => [
  { value: "off" as const, label: t("loyalty.mode_off") },
  { value: "optional" as const, label: t("loyalty.mode_optional") },
  { value: "required" as const, label: t("loyalty.mode_required") },
];
const unitWord = (u: "points" | "stamps") => (u === "stamps" ? t("loyalty.unit_stamps") : t("loyalty.unit_points"));
const cents = (euros: string) => Math.round(Number(euros.replace(",", ".")) * 100);

/**
 * The guest loyalty card (ADR 0040, phase 2): where guests get a card, how a sale earns, which details are asked for, and the rewards.
 * Whoever may write sets it; whoever may read sees it. The scan at the till is in the phone app.
 */
export function LoyaltyScreen({ role }: { role: string; go: (path: string) => void }) {
  const loaded = useRecord<Loaded>(() => api<Loaded>("/kitchen/loyalty/program"), "loyalty-program");
  const canWrite = may(role, "loyalty", "write");
  return (
    <>
      <ScreenHeader kicker={t("loyalty.backOffice")} title={t("loyalty.title")} />
      <Body>
        <p className="fc-line__sub">{t("loyalty.intro")}</p>
        <RecordGate record={loaded}>
          {(data) =>
            data ? (
              <>
                <JoinLink />
                <ProgramForm start={data.program} canWrite={canWrite} />
                {may(role, "settings", "write") ? <WalletSection /> : null}
                <Rewards start={data.rewards} canWrite={canWrite} />
                {canWrite ? <MailingSection /> : null}
                {may(role, "settings", "write") ? <OddActivity /> : null}
              </>
            ) : null
          }
        </RecordGate>
      </Body>
    </>
  );
}

function JoinLink() {
  const link = useRecord<{ url: string; qr: string }>(() => api("/kitchen/loyalty/join-link"), "loyalty-link");
  const [status, setStatus] = useState<string | null>(null);
  return (
    <section>
      <h2>{t("loyalty.joinTitle")}</h2>
      <p className="fc-line__sub">{t("loyalty.joinHint")}</p>
      <RecordGate record={link}>
        {(l) =>
          l ? (
            <>
              <img src={l.qr} alt={t("loyalty.qrAlt")} width={200} height={200} />
              <TextField label={t("loyalty.joinLink")} value={l.url} onChange={() => undefined} />
              <Actions>
                <Button
                  variant="secondary"
                  onClick={() => void copyText(l.url).then((ok) => setStatus(ok ? t("loyalty.copied") : t("loyalty.copyFailed")))}
                >
                  {t("loyalty.copyLink")}
                </Button>
              </Actions>
              <div role="status">{status ? <Notice toast>{status}</Notice> : null}</div>
            </>
          ) : null
        }
      </RecordGate>
    </section>
  );
}

interface Wallet {
  issuerId: string;
  serviceEmail: string;
  programName: string;
  logoUrl: string;
  colour: string;
  hasKey: boolean;
  keyHint: string;
  ready: boolean;
}

function WalletSection() {
  const loaded = useRecord<Wallet>(() => api<Wallet>("/kitchen/loyalty/wallet"), "loyalty-wallet");
  return <RecordGate record={loaded}>{(w) => (w ? <WalletForm start={w} /> : null)}</RecordGate>;
}

/** Google Wallet card (ADR 0040, phase 3): the business's own Google details. The key is typed once and never shown again. */
function WalletForm({ start }: { start: Wallet }) {
  const [w, setW] = useState({
    issuerId: start.issuerId,
    serviceEmail: start.serviceEmail,
    programName: start.programName,
    logoUrl: start.logoUrl,
    colour: start.colour,
    privateKey: "",
  });
  const [saved, setSaved] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set =
    <K extends keyof typeof w>(k: K) =>
    (v: string) => {
      setW((old) => ({ ...old, [k]: v }));
      setStatus(null);
    };
  async function save(e: FormEvent | null, removeKey = false) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const { privateKey, ...rest } = w;
      const out = await api<Wallet>("/kitchen/loyalty/wallet", {
        method: "PUT",
        body: removeKey ? { ...rest, privateKey: "" } : privateKey.trim() ? { ...rest, privateKey } : rest,
      });
      setSaved(out);
      setW((old) => ({ ...old, privateKey: "" }));
      setStatus(t("loyalty.walletSaved"));
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void save(e)} noValidate>
      <h2>{t("loyalty.walletTitle")}</h2>
      <p className="fc-line__sub">{t("loyalty.walletHint")}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <TextField label={t("loyalty.walletIssuer")} value={w.issuerId} onChange={set("issuerId")} inputMode="numeric" />
      <TextField label={t("loyalty.walletEmail")} value={w.serviceEmail} onChange={set("serviceEmail")} inputMode="email" />
      <TextField label={t("loyalty.walletName")} value={w.programName} onChange={set("programName")} />
      <TextField label={t("loyalty.walletLogo")} value={w.logoUrl} onChange={set("logoUrl")} hint={t("loyalty.walletLogoHint")} />
      <TextField label={t("loyalty.walletColour")} value={w.colour} onChange={set("colour")} />
      <TextField
        label={saved.hasKey ? t("loyalty.walletKeyReplace", { hint: saved.keyHint }) : t("loyalty.walletKey")}
        value={w.privateKey}
        onChange={set("privateKey")}
        type="password"
        hint={t("loyalty.walletKeyHint")}
      />
      <p className="fc-line__sub">{saved.ready ? t("loyalty.walletReady") : t("loyalty.walletNotReady")}</p>
      <div role="status">{status ? <Notice toast>{status}</Notice> : null}</div>
      <Actions>
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy ? t("loyalty.saving") : t("loyalty.save")}
        </Button>
        {saved.hasKey ? (
          <Button variant="secondary" disabled={busy} onClick={() => void save(null, true)}>
            {t("loyalty.walletRemoveKey")}
          </Button>
        ) : null}
      </Actions>
    </form>
  );
}

function ProgramForm({ start, canWrite }: { start: Program; canWrite: boolean }) {
  const [p, setP] = useState({
    earnBasis: start.earnBasis,
    pointsPerUnit: String(start.pointsPerUnit),
    stampsOn: start.stampsOn ? "on" : "off",
    stampGoal: String(start.stampGoal),
    stampMin: (start.stampMinCents / 100).toFixed(2),
    expireMonths: String(start.expireMonths),
    firstNameMode: start.firstNameMode,
    emailMode: start.emailMode,
    birthDateMode: start.birthDateMode,
    shareSites: start.shareSites ? "shared" : "each",
    birthdayPoints: String(start.birthdayPoints),
    confirmFrom: String(start.confirmFrom),
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const set =
    <K extends keyof typeof p>(k: K) =>
    (v: (typeof p)[K]) => {
      setP((old) => ({ ...old, [k]: v }));
      setStatus(null);
    };
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await api("/kitchen/loyalty/program", {
        method: "PUT",
        body: {
          earnBasis: p.earnBasis,
          pointsPerUnit: Number(p.pointsPerUnit),
          stampsOn: p.stampsOn === "on",
          stampGoal: Number(p.stampGoal),
          stampMinCents: cents(p.stampMin),
          expireMonths: Number(p.expireMonths),
          firstNameMode: p.firstNameMode,
          emailMode: p.emailMode,
          birthDateMode: p.birthDateMode,
          shareSites: p.shareSites === "shared",
          birthdayPoints: p.birthDateMode === "off" ? 0 : Number(p.birthdayPoints),
          confirmFrom: Number(p.confirmFrom),
        },
      });
      setStatus(t("loyalty.saved"));
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={save} noValidate>
      <h2>{t("loyalty.programTitle")}</h2>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <SelectField
        label={t("loyalty.earnBasis")}
        value={p.earnBasis}
        onChange={set("earnBasis")}
        options={[
          { value: "euro" as const, label: t("loyalty.basis_euro") },
          { value: "item" as const, label: t("loyalty.basis_item") },
          { value: "purchase" as const, label: t("loyalty.basis_purchase") },
        ]}
      />
      <TextField label={t("loyalty.pointsPerUnit")} value={p.pointsPerUnit} onChange={set("pointsPerUnit")} inputMode="numeric" />
      <SelectField
        label={t("loyalty.stamps")}
        value={p.stampsOn}
        onChange={set("stampsOn")}
        options={[
          { value: "off", label: t("loyalty.stampsOff") },
          { value: "on", label: t("loyalty.stampsOn") },
        ]}
      />
      {p.stampsOn === "on" ? (
        <>
          <TextField label={t("loyalty.stampGoal")} value={p.stampGoal} onChange={set("stampGoal")} inputMode="numeric" />
          <TextField label={t("loyalty.stampMin")} value={p.stampMin} onChange={set("stampMin")} inputMode="decimal" />
        </>
      ) : null}
      <TextField
        label={t("loyalty.expireMonths")}
        value={p.expireMonths}
        onChange={set("expireMonths")}
        inputMode="numeric"
        hint={t("loyalty.expireHint")}
      />
      <SelectField label={t("loyalty.firstName")} value={p.firstNameMode} onChange={set("firstNameMode")} options={modeOptions()} />
      <SelectField label={t("loyalty.email")} value={p.emailMode} onChange={set("emailMode")} options={modeOptions()} />
      <SelectField label={t("loyalty.birthDate")} value={p.birthDateMode} onChange={set("birthDateMode")} options={modeOptions()} />
      <p className="fc-line__sub">{t("loyalty.detailsHint")}</p>
      {p.birthDateMode !== "off" ? (
        <TextField
          label={t("loyalty.birthdayPoints")}
          value={p.birthdayPoints}
          onChange={set("birthdayPoints")}
          inputMode="numeric"
          hint={t("loyalty.birthdayHint")}
        />
      ) : null}
      <TextField
        label={t("loyalty.confirmFrom")}
        value={p.confirmFrom}
        onChange={set("confirmFrom")}
        inputMode="numeric"
        hint={t("loyalty.confirmHint")}
      />
      <SelectField
        label={t("loyalty.shareSites")}
        value={p.shareSites}
        onChange={set("shareSites")}
        options={[
          { value: "shared", label: t("loyalty.shared") },
          { value: "each", label: t("loyalty.perSite") },
        ]}
      />
      <div role="status">{status ? <Notice toast>{status}</Notice> : null}</div>
      {canWrite ? (
        <Actions>
          <Button type="submit" variant="secondary" disabled={busy}>
            {busy ? t("loyalty.saving") : t("loyalty.save")}
          </Button>
        </Actions>
      ) : null}
    </form>
  );
}

function Rewards({ start, canWrite }: { start: Reward[]; canWrite: boolean }) {
  const [list, setList] = useState(start);
  const [error, setError] = useState<string | null>(null);
  const dishes = useRecord<Dish[]>(() => api<Dish[]>("/kitchen/menu").catch(() => []), "loyalty-dishes");
  const [f, setF] = useState({ name: "", kind: "percent", percent: "100", menuItemId: "", cost: "10", unit: "points" });
  const [busy, setBusy] = useState(false);
  const dishName = (id: string | null) => (dishes.status === "ready" ? (dishes.value?.find((d) => d.id === id)?.name ?? "") : "");
  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const made = await api<Reward>("/kitchen/loyalty/rewards", {
        method: "POST",
        body: {
          name: f.name,
          kind: f.kind,
          ...(f.kind === "percent" ? { percent: Number(f.percent) } : { menuItemId: f.menuItemId }),
          cost: Number(f.cost),
          unit: f.unit,
        },
      });
      setList((old) => [...old, made]);
      setF((old) => ({ ...old, name: "" }));
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }
  async function toggle(r: Reward) {
    setError(null);
    try {
      const changed = await api<Reward>(`/kitchen/loyalty/rewards/${r.id}`, { method: "PUT", body: { active: !r.active } });
      setList((old) => old.map((x) => (x.id === r.id ? changed : x)));
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <section>
      <h2>{t("loyalty.rewardsTitle")}</h2>
      <p className="fc-line__sub">{t("loyalty.rewardsHint")}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {list.length ? (
        list.map((r) => (
          <Line
            key={r.id}
            label={r.name}
            sub={[
              r.kind === "percent"
                ? t("loyalty.rewardPercent", { percent: r.percent })
                : t("loyalty.rewardItem", { name: dishName(r.menuItemId) }),
              t("loyalty.rewardCost", { cost: r.cost, unit: unitWord(r.unit) }),
              r.active ? "" : t("loyalty.rewardOff"),
            ]
              .filter(Boolean)
              .join(" · ")}
            value={
              canWrite ? (
                <Button variant="secondary" onClick={() => void toggle(r)}>
                  {r.active ? t("loyalty.switchOff") : t("loyalty.switchOn")}
                </Button>
              ) : null
            }
          />
        ))
      ) : (
        <p className="fc-line__sub">{t("loyalty.noRewards")}</p>
      )}
      {canWrite ? (
        <form onSubmit={add} noValidate>
          <h3>{t("loyalty.newReward")}</h3>
          <TextField label={t("loyalty.rewardName")} value={f.name} onChange={(v) => setF({ ...f, name: v })} />
          <SelectField
            label={t("loyalty.rewardKind")}
            value={f.kind}
            onChange={(v) => setF({ ...f, kind: v })}
            options={[
              { value: "percent", label: t("loyalty.kind_percent") },
              { value: "item", label: t("loyalty.kind_item") },
            ]}
          />
          {f.kind === "percent" ? (
            <TextField
              label={t("loyalty.rewardPercentField")}
              value={f.percent}
              onChange={(v) => setF({ ...f, percent: v })}
              inputMode="numeric"
            />
          ) : (
            <SelectField
              label={t("loyalty.rewardDish")}
              value={f.menuItemId}
              onChange={(v) => setF({ ...f, menuItemId: v })}
              options={[
                { value: "", label: t("loyalty.chooseDish") },
                ...(dishes.status === "ready" ? (dishes.value ?? []).map((d) => ({ value: d.id, label: d.name })) : []),
              ]}
            />
          )}
          <TextField label={t("loyalty.rewardCostField")} value={f.cost} onChange={(v) => setF({ ...f, cost: v })} inputMode="numeric" />
          <SelectField
            label={t("loyalty.rewardUnit")}
            value={f.unit}
            onChange={(v) => setF({ ...f, unit: v })}
            options={[
              { value: "points", label: t("loyalty.unit_points") },
              { value: "stamps", label: t("loyalty.unit_stamps") },
            ]}
          />
          <Actions>
            <Button type="submit" variant="secondary" disabled={busy}>
              {t("loyalty.addReward")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </section>
  );
}

interface Odd {
  rule: "many_credits_one_card" | "large_credit" | "many_rewards" | "many_corrections";
  by: string | null;
  card: string | null;
  count: number;
  points: number;
  from: number;
  to: number;
}
/** One line per rule, written out so each text is found by its name. */
const oddLabel = (rule: Odd["rule"], values: Record<string, string | number>) => {
  if (rule === "many_credits_one_card") return t("loyalty.odd_many_credits_one_card", values);
  if (rule === "large_credit") return t("loyalty.odd_large_credit", values);
  if (rule === "many_rewards") return t("loyalty.odd_many_rewards", values);
  return t("loyalty.odd_many_corrections", values);
};
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** What looks odd in the loyalty log (L7): a list for owners and admins, read from the log alone. It blocks nothing. */
function OddActivity() {
  const odd = useRecord<Odd[]>(() => api<Odd[]>("/kitchen/loyalty/odd-activity?days=30"), "loyalty-odd");
  return (
    <section>
      <h2>{t("loyalty.oddTitle")}</h2>
      <p className="fc-line__sub">{t("loyalty.oddHint")}</p>
      <RecordGate record={odd}>
        {(list) =>
          list && list.length ? (
            list.map((f, i) => (
              <Line
                key={`${f.rule}-${f.to}-${i}`}
                label={oddLabel(f.rule, {
                  who: f.by ?? t("loyalty.oddSomeone"),
                  card: f.card ?? "",
                  count: f.count,
                  points: f.points,
                })}
                sub={f.from === f.to ? day(f.to) : t("loyalty.oddBetween", { from: day(f.from), to: day(f.to) })}
                value=""
              />
            ))
          ) : (
            <p className="fc-line__sub">{t("loyalty.oddNone")}</p>
          )
        }
      </RecordGate>
    </section>
  );
}

interface Mailings {
  mailOn: boolean;
  audience: number;
  mailings: { id: string; subject: string; language: string; recipients: number; createdAt: number }[];
}

/** Special offers by mail: only to guests who confirmed by email (ADR 0040); the server asks for the password and sends nothing else. */
function MailingSection() {
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const loaded = useRecord<Mailings>(() => api<Mailings>("/kitchen/loyalty/mailings"), `loyalty-mailings-${version}`);
  return (
    <RecordGate record={loaded}>
      {(m) =>
        m ? (
          <MailingForm
            data={m}
            status={status}
            sent={(n) => {
              setStatus(t("loyalty.mailSent", { count: n }));
              setVersion((v) => v + 1);
            }}
          />
        ) : null
      }
    </RecordGate>
  );
}

function MailingForm({ data, status, sent }: { data: Mailings; status: string | null; sent: (count: number) => void }) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [language, setLanguage] = useState<"en" | "nl" | "fr">("en");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    setBusy(true);
    setError(null);
    try {
      const out = await api<{ sent: number }>("/kitchen/loyalty/mailings", { method: "POST", body: { subject, body, language } });
      setSubject("");
      setBody("");
      setSure(false);
      sent(out.sent);
    } catch (err) {
      setError(said(err));
      setSure(false);
    } finally {
      setBusy(false);
    }
  }
  const ready = data.mailOn && data.audience > 0;
  return (
    <section>
      <h2>{t("loyalty.mailTitle")}</h2>
      <p className="fc-line__sub">{t("loyalty.mailHint")}</p>
      {!data.mailOn ? <Notice tone="info">{t("loyalty.mailOff")}</Notice> : null}
      {data.mailOn && data.audience === 0 ? <p className="fc-line__sub">{t("loyalty.mailNobody")}</p> : null}
      {ready ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSure(true);
          }}
          noValidate
        >
          <p className="fc-line__sub">{t("loyalty.mailAudience", { count: data.audience })}</p>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <TextField label={t("loyalty.mailSubject")} value={subject} onChange={setSubject} />
          <TextAreaField label={t("loyalty.mailBody")} value={body} onChange={setBody} rows={6} hint={t("loyalty.mailBodyHint")} />
          <SelectField
            label={t("loyalty.mailLanguage")}
            value={language}
            onChange={setLanguage}
            hint={t("loyalty.mailLanguageHint")}
            options={[
              { value: "en", label: "English" },
              { value: "nl", label: "Nederlands" },
              { value: "fr", label: "Français" },
            ]}
          />
          {sure ? (
            <>
              <p role="alert">{t("loyalty.mailSure", { count: data.audience })}</p>
              <Actions>
                <Button disabled={busy} onClick={() => void send()}>
                  {busy ? t("loyalty.mailSending") : t("loyalty.mailYes")}
                </Button>
                <Button variant="secondary" disabled={busy} onClick={() => setSure(false)}>
                  {t("loyalty.mailCancel")}
                </Button>
              </Actions>
            </>
          ) : (
            <Actions>
              <Button type="submit" disabled={!subject.trim() || !body.trim()}>
                {t("loyalty.mailSend", { count: data.audience })}
              </Button>
            </Actions>
          )}
        </form>
      ) : null}
      <div role="status">{status ? <Notice toast>{status}</Notice> : null}</div>
      <h3>{t("loyalty.mailPast")}</h3>
      {data.mailings.length === 0 ? (
        <p className="fc-line__sub">{t("loyalty.mailPastNone")}</p>
      ) : (
        data.mailings.map((m) => (
          <Line key={m.id} label={m.subject} sub={t("loyalty.mailPastLine", { date: day(m.createdAt), count: m.recipients })} value="" />
        ))
      )}
    </section>
  );
}
