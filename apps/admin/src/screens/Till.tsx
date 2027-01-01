import { useEffect, useState, type FormEvent } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  FilterChips,
  Line,
  Notice,
  RecordGate,
  ToggleChips,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  useRecord,
  dateLocale,
  copyText,
} from "@foodcost/ui";
import { api, ApiError, confirmPassword, may } from "../api.ts";
import en from "../locales/en/till.json";

const t = textsOf("admin", en);

interface Site {
  id: string;
  name: string;
}
interface Hub {
  id: string;
  name: string;
  siteId: string;
  lastSeenAt: number | null;
  nationalNumbers?: boolean;
  /** False: the till said it is not a registered cash register. An older answer has no such field: registered. */
  registered?: boolean;
}
interface MenuGroup {
  id?: string;
  code: string;
  name: string;
  /** The food cost target of the group's dishes in percent; null = the company's. */
  targetPercent?: number | null;
}
/** A row of the menu group form: the target is typed as text, so "2" on the way to "22" is not read as a number yet. */
type GroupRow = MenuGroup & { target?: string };
interface Dish {
  id: string;
  name: string;
  category: string | null;
  productCode: string | null;
  menuGroupId: string | null;
  codeFixed: boolean;
}
interface Products {
  menuGroups: Required<MenuGroup>[];
  dishes: Dish[];
}
interface Versions {
  versions: { number: number; publishedAt: number; products: number }[];
  ready: number;
  leftOut: { id: string; name: string; reasons: string[] }[];
}
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("till.failed"));
const day = (at: number) => new Date(at).toLocaleString(dateLocale(), { dateStyle: "medium", timeStyle: "short" });

/**
 * Our own till, from the back office (ADR 0011): connect a till's hub to a site, give each dish the product code and menu group a
 * till knows it by, and publish the menu as a numbered version. Nothing here sells anything: the till does, and it is not out yet.
 */
export function TillScreen({ role }: { role: string }) {
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "till-sites");
  const menu = may(role, "menu", "write");
  const devices = may(role, "device", "read");
  // The page is three short ones: the tills, the menu's till fields and publishing. The menu is where people mostly work.
  const [section, setSection] = useState<"tills" | "menu" | "publish">(menu ? "menu" : "tills");
  const sections = [
    ...(devices ? [{ value: "tills" as const, label: t("till.tabTills") }] : []),
    ...(menu
      ? [
          { value: "menu" as const, label: t("till.tabMenu") },
          { value: "publish" as const, label: t("till.tabPublish") },
        ]
      : []),
  ];
  // A change of the dishes changes what publishing would send, so the last part reads again.
  const [changed, setChanged] = useState(0);
  return (
    <>
      <ScreenHeader kicker={t("till.backOffice")} title={t("till.title")} />
      <Body>
        <p className="fc-line__sub">{t("till.intro")}</p>
        {sections.length > 1 ? <FilterChips label={t("till.tabs")} value={section} onChange={setSection} options={sections} /> : null}
        <RecordGate record={sites}>
          {(loaded) => (
            <>
              {devices && section === "tills" ? (
                <>
                  <Hubs sites={loaded!} canWrite={may(role, "device", "write")} seesNumbers={may(role, "hr", "read")} />
                  <GiftCards sites={loaded!} canWrite={may(role, "device", "write")} />
                  <Display sites={loaded!} canWrite={may(role, "device", "write")} />
                </>
              ) : null}
              {menu && section === "menu" ? (
                <>
                  <MenuGroups onSaved={() => setChanged((n) => n + 1)} key={`d${changed}`} />
                  <Dishes onSaved={() => setChanged((n) => n + 1)} stamp={changed} />
                  <TimedPrices stamp={changed} />
                </>
              ) : null}
              {menu && section === "publish" ? <Publish sites={loaded!} stamp={changed} /> : null}
            </>
          )}
        </RecordGate>
      </Body>
    </>
  );
}

type TabName = "order" | "tables" | "tickets";
type LayoutPreset = "standard" | "ticket_left" | "large_products" | "compact" | "list" | "wide_ticket";
interface DisplayChoice {
  trainingDisplay: "band" | "background";
  layout: { preset: LayoutPreset; tabs: TabName[] };
}

const tabName = (tab: TabName) => (tab === "order" ? t("till.tab.order") : tab === "tables" ? t("till.tab.tables") : t("till.tab.tickets"));

/** How one site's till screen looks: how Training is shown, a layout preset and the order of the working tabs. Managers only. */
interface GiftCard {
  id: string;
  last4: string;
  balanceCents: number;
  issuedCents: number;
  expiresAt: number | null;
  note: string | null;
  state: "usable" | "empty" | "voided" | "expired" | "overdrawn";
}
const giftState = (state: GiftCard["state"]) =>
  state === "usable"
    ? t("till.giftState.usable")
    : state === "empty"
      ? t("till.giftState.empty")
      : state === "voided"
        ? t("till.giftState.voided")
        : state === "expired"
          ? t("till.giftState.expired")
          : t("till.giftState.overdrawn");
const euros = (cents: number) => (cents / 100).toFixed(2);
/** What a person typed ("12.50", "12,5") as whole cents, or null when it is not an amount. */
const centsOf = (text: string): number | null => {
  const v = text.trim().replace(",", ".");
  return /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : null;
};

/** Gift cards (till contract 0.8.0): made here, spent at the till. The code is shown once, in the answer to making it. */
function GiftCards({ sites, canWrite }: { sites: Site[]; canWrite: boolean }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<{ cards: GiftCard[] }>(() => api<{ cards: GiftCard[] }>("/kitchen/tills/gift-cards"), `till-gifts-${reload}`);
  const [amount, setAmount] = useState("");
  const [lastDay, setLastDay] = useState("");
  const [note, setNote] = useState("");
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  async function make(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    setMessage(null);
    const cents = centsOf(amount);
    if (cents === null) return setProblem(t("till.giftBadAmount"));
    try {
      const end = lastDay ? new Date(`${lastDay}T23:59:59`).getTime() : null;
      const made = await api<{ code: string }>("/kitchen/tills/gift-cards", {
        method: "POST",
        body: { amountCents: cents, siteId, expiresAt: end, note },
      });
      setCode(made.code);
      setAmount("");
      setLastDay("");
      setNote("");
      setReload((n) => n + 1);
    } catch (err) {
      setProblem(said(err));
    }
  }
  async function cancel(card: GiftCard) {
    setProblem(null);
    setMessage(null);
    try {
      const { recent } = await api<{ recent: boolean }>("/kitchen/confirm-password");
      if (!recent && !(await confirmPassword())) return;
      await api(`/kitchen/tills/gift-cards/${card.id}/void`, { method: "POST", body: {} });
      setMessage(t("till.giftCancelled", { last4: card.last4 }));
      setCancelling(null);
      setReload((n) => n + 1);
    } catch (err) {
      setProblem(said(err));
    }
  }
  return (
    <section aria-labelledby="till-gifts">
      <h2 className="fc-h2" id="till-gifts">
        {t("till.giftTitle")}
      </h2>
      <p className="fc-line__sub">{t("till.giftIntro")}</p>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {code ? (
        <Notice tone="info">
          {t("till.giftMade", { code })}{" "}
          <Button
            variant="secondary"
            onClick={() => void copyText(code).then((ok) => setMessage(ok ? t("till.giftCopied") : t("till.giftCopyFailed")))}
          >
            {t("till.giftCopy")}
          </Button>
        </Notice>
      ) : null}
      <RecordGate record={record}>
        {(loaded) => (
          <>
            {loaded!.cards.length === 0 ? <p className="fc-line__sub">{t("till.giftNone")}</p> : null}
            {loaded!.cards.map((c) => (
              <div key={c.id}>
                <Line
                  label={t("till.giftRow", { last4: c.last4, left: euros(Math.max(0, c.balanceCents)), start: euros(c.issuedCents) })}
                  sub={[c.expiresAt ? t("till.giftUntil", { day: day(c.expiresAt) }) : "", c.note ?? ""].filter(Boolean).join(" · ")}
                  value={giftState(c.state)}
                />
                {canWrite && c.state !== "voided" && cancelling === c.id ? (
                  <>
                    <p className="fc-line__sub">{t("till.giftCancelHint")}</p>
                    <Actions>
                      <Button onClick={() => void cancel(c)}>{t("till.giftCancelSure", { last4: c.last4 })}</Button>
                      <Button variant="secondary" onClick={() => setCancelling(null)}>
                        {t("till.cancel")}
                      </Button>
                    </Actions>
                  </>
                ) : canWrite && c.state !== "voided" ? (
                  <Actions>
                    <Button variant="secondary" onClick={() => setCancelling(c.id)} label={t("till.giftCancelNamed", { last4: c.last4 })}>
                      {t("till.giftCancel")}
                    </Button>
                  </Actions>
                ) : null}
              </div>
            ))}
            {canWrite ? (
              <form onSubmit={(e) => void make(e)}>
                <TextField
                  label={t("till.giftAmount")}
                  hint={t("till.giftAmountHint")}
                  value={amount}
                  onChange={setAmount}
                  required
                  error={problem ?? undefined}
                />
                <TextField
                  label={t("till.giftLastDay")}
                  hint={t("till.giftLastDayHint")}
                  type="date"
                  value={lastDay}
                  onChange={setLastDay}
                />
                {sites.length > 1 ? (
                  <SelectField
                    label={t("till.giftSite")}
                    value={siteId}
                    onChange={setSiteId}
                    options={sites.map((s) => ({ value: s.id, label: s.name }))}
                  />
                ) : null}
                <TextField label={t("till.giftNote")} hint={t("till.giftNoteHint")} value={note} onChange={setNote} />
                <Actions>
                  <Button type="submit">{t("till.giftMake")}</Button>
                </Actions>
              </form>
            ) : null}
          </>
        )}
      </RecordGate>
    </section>
  );
}

function Display({ sites, canWrite }: { sites: Site[]; canWrite: boolean }) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const record = useRecord<{ display: DisplayChoice }>(
    () => api<{ display: DisplayChoice }>(`/kitchen/tills/display?siteId=${encodeURIComponent(siteId)}`),
    `till-display-${siteId}`,
  );
  if (sites.length === 0) return null;
  return (
    <section aria-labelledby="till-display">
      <h2 className="fc-h2" id="till-display">
        {t("till.displayTitle")}
      </h2>
      <p className="fc-line__sub">{t("till.displayHint")}</p>
      {sites.length > 1 ? (
        <SelectField
          label={t("till.displaySite")}
          value={siteId}
          onChange={setSiteId}
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
        />
      ) : null}
      <RecordGate record={record}>
        {(loaded) => <DisplayForm key={siteId} siteId={siteId} start={loaded!.display} canWrite={canWrite} />}
      </RecordGate>
      <ArrangementLine />
    </section>
  );
}
/**
 * Which arrangement the order screen's regions follow (ADR 0050, sixth step): the business's own template of the kind "Till and
 * CheckOut", made in Management, Templates, or none (the till draws its layout above). One template for the business, every site's hub.
 */
function ArrangementLine() {
  const [own, setOwn] = useState<boolean | null>(null);
  useEffect(() => {
    api<{ template: { pages?: { order?: { regions?: object } } } | null }>("/kitchen/template?kind=till").then(
      (r) => setOwn(!!r.template?.pages?.order?.regions),
      () => setOwn(null),
    );
  }, []);
  if (own === null) return null;
  return (
    <p className="fc-line__sub">
      {own ? t("till.arrangementOwn") : t("till.arrangementStandard")} <a href="#templates/till">{t("till.arrangementLink")}</a>
    </p>
  );
}
function DisplayForm({ siteId, start, canWrite }: { siteId: string; start: DisplayChoice; canWrite: boolean }) {
  const [training, setTraining] = useState(start.trainingDisplay);
  const [preset, setPreset] = useState(start.layout.preset);
  const [tabs, setTabs] = useState<TabName[]>(start.layout.tabs);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const move = (i: number, by: -1 | 1) => {
    const next = [...tabs];
    const to = i + by;
    if (to < 0 || to >= next.length) return;
    [next[i], next[to]] = [next[to]!, next[i]!];
    setTabs(next);
    setDone(false);
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/kitchen/tills/display", { method: "PUT", body: { siteId, trainingDisplay: training, preset, tabs } });
      setDone(true);
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      <SelectField
        label={t("till.trainingLook")}
        hint={t("till.trainingLookHint")}
        value={training}
        onChange={(v) => setTraining(v as DisplayChoice["trainingDisplay"])}
        options={[
          { value: "band", label: t("till.trainingBand") },
          { value: "background", label: t("till.trainingBackground") },
        ]}
        disabled={!canWrite}
      />
      <SelectField
        label={t("till.layout")}
        value={preset}
        onChange={(v) => setPreset(v as DisplayChoice["layout"]["preset"])}
        options={[
          { value: "standard", label: t("till.layoutStandard") },
          { value: "ticket_left", label: t("till.layoutTicketLeft") },
          { value: "large_products", label: t("till.layoutLarge") },
          { value: "compact", label: t("till.layoutCompact") },
          { value: "list", label: t("till.layoutList") },
          { value: "wide_ticket", label: t("till.layoutWideTicket") },
        ]}
        disabled={!canWrite}
      />
      <h3>{t("till.tabOrder")}</h3>
      {tabs.map((tab, i) => (
        <div key={tab} className="bo-screen">
          <Line label={tabName(tab)} value="" />
          {canWrite ? (
            <Actions>
              <Button
                variant="secondary"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                label={t("till.moveUpNamed", { name: tabName(tab) })}
              >
                {t("till.moveUp")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => move(i, 1)}
                disabled={i === tabs.length - 1}
                label={t("till.moveDownNamed", { name: tabName(tab) })}
              >
                {t("till.moveDown")}
              </Button>
            </Actions>
          ) : null}
        </div>
      ))}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {done ? <Notice tone="info">{t("till.displaySaved")}</Notice> : null}
      {canWrite ? (
        <Actions>
          <Button type="submit">{t("till.displaySave")}</Button>
        </Actions>
      ) : null}
    </form>
  );
}

function Hubs({ sites, canWrite, seesNumbers }: { sites: Site[]; canWrite: boolean; seesNumbers: boolean }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<{ tills: Hub[] }>(() => api<{ tills: Hub[] }>("/kitchen/tills"), `tills-${reload}`);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  async function connect(e: FormEvent, site: string) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api("/kitchen/tills", { method: "POST", body: { code: code.trim().toUpperCase(), siteId: site, name } });
      setMessage(t("till.connected", { name: name.trim() }));
      setCode("");
      setName("");
      setReload((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }
  async function remove(hub: Hub) {
    setError(null);
    setMessage(null);
    try {
      const { recent } = await api<{ recent: boolean }>("/kitchen/confirm-password");
      if (!recent && !(await confirmPassword())) return;
      await api(`/kitchen/tills/${hub.id}`, { method: "DELETE" });
      setMessage(t("till.removed", { name: hub.name }));
      setRemoving(null);
      setReload((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }
  /** National numbers go to a till only when someone who may read them says so, with the password again. */
  async function numbers(hub: Hub, send: boolean) {
    setError(null);
    setMessage(null);
    try {
      const { recent } = await api<{ recent: boolean }>("/kitchen/confirm-password");
      if (!recent && !(await confirmPassword())) return;
      await api(`/kitchen/tills/${hub.id}/national-numbers`, { method: "PUT", body: { send } });
      setMessage(send ? t("till.numbersNowOn", { name: hub.name }) : t("till.numbersNowOff", { name: hub.name }));
      setReload((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <section aria-labelledby="till-hubs">
      <h2 className="fc-h2" id="till-hubs">
        {t("till.hubsTitle")}
      </h2>
      {message ? <Notice tone="info">{message}</Notice> : null}
      <RecordGate record={record}>
        {(loaded) => {
          const hubs = loaded!.tills;
          const free = sites.filter((s) => !hubs.some((h) => h.siteId === s.id));
          const chosen = free.some((s) => s.id === siteId) ? siteId : (free[0]?.id ?? "");
          return (
            <>
              {hubs.length === 0 ? <EmptyState>{t("till.noHubs")}</EmptyState> : null}
              {hubs.map((h) => (
                <div key={h.id} className="bo-screen">
                  <Line
                    label={h.name}
                    sub={
                      h.lastSeenAt
                        ? t("till.hubSeen", { site: sites.find((s) => s.id === h.siteId)?.name ?? "", when: day(h.lastSeenAt) })
                        : t("till.hubNeverSeen", { site: sites.find((s) => s.id === h.siteId)?.name ?? "" })
                    }
                    value=""
                  />
                  {h.registered === false ? <p className="fc-line__sub">{t("till.notRegistered")}</p> : null}
                  {canWrite && seesNumbers && h.registered !== false ? (
                    <>
                      <p className="fc-line__sub">{h.nationalNumbers ? t("till.numbersOn") : t("till.numbersOff")}</p>
                      <p className="fc-line__sub">{t("till.numbersHint")}</p>
                      <Actions>
                        <Button
                          variant="secondary"
                          onClick={() => void numbers(h, !h.nationalNumbers)}
                          label={
                            h.nationalNumbers
                              ? t("till.numbersTurnOffNamed", { name: h.name })
                              : t("till.numbersTurnOnNamed", { name: h.name })
                          }
                        >
                          {h.nationalNumbers ? t("till.numbersTurnOff") : t("till.numbersTurnOn")}
                        </Button>
                      </Actions>
                    </>
                  ) : null}
                  {canWrite && removing === h.id ? (
                    <>
                      <p className="fc-line__sub">{t("till.removeHint")}</p>
                      <Actions>
                        <Button onClick={() => void remove(h)}>{t("till.removeSure", { name: h.name })}</Button>
                        <Button variant="secondary" onClick={() => setRemoving(null)}>
                          {t("till.cancel")}
                        </Button>
                      </Actions>
                    </>
                  ) : canWrite ? (
                    <Actions>
                      <Button variant="secondary" onClick={() => setRemoving(h.id)} label={t("till.removeNamed", { name: h.name })}>
                        {t("till.remove")}
                      </Button>
                    </Actions>
                  ) : null}
                </div>
              ))}
              {canWrite && free.length > 0 ? (
                <form onSubmit={(e) => void connect(e, chosen)}>
                  <h3>{t("till.connectTitle")}</h3>
                  <p className="fc-line__sub">{t("till.connectHint")}</p>
                  <TextField label={t("till.code")} value={code} onChange={setCode} required error={error ?? undefined} />
                  {free.length > 1 ? (
                    <SelectField
                      label={t("till.site")}
                      value={chosen}
                      onChange={setSiteId}
                      options={free.map((s) => ({ value: s.id, label: s.name }))}
                    />
                  ) : null}
                  <TextField label={t("till.hubName")} hint={t("till.hubNameHint")} value={name} onChange={setName} required />
                  <Actions>
                    <Button type="submit">{t("till.connect")}</Button>
                  </Actions>
                </form>
              ) : canWrite ? (
                <p className="fc-line__sub">{t("till.everySiteHasOne")}</p>
              ) : null}
              {error && !(canWrite && free.length > 0) ? (
                <Notice tone="error" toast>
                  {error}
                </Notice>
              ) : null}
            </>
          );
        }}
      </RecordGate>
    </section>
  );
}

function MenuGroups({ onSaved }: { onSaved: () => void }) {
  const record = useRecord<Products>(() => api<Products>("/kitchen/tills/products"), "till-menu-groups");
  return (
    <section aria-labelledby="till-menu-groups">
      <h2 className="fc-h2" id="till-menu-groups">
        {t("till.menuGroupsTitle")}
      </h2>
      <RecordGate record={record}>{(loaded) => <MenuGroupsFold start={loaded!.menuGroups} onSaved={onSaved} />}</RecordGate>
    </section>
  );
}

/** Once there are menu groups the list folds to one line, so the dishes below it are not pushed off the screen. */
function MenuGroupsFold({ start, onSaved }: { start: MenuGroup[]; onSaved: () => void }) {
  return (
    <details className="fc-details" open={start.length === 0 ? true : undefined}>
      <summary>
        {start.length === 0
          ? t("till.menuGroupsNone")
          : t("till.menuGroupsSummary", { count: start.length, names: start.map((g) => g.name).join(", ") })}
      </summary>
      <p className="fc-line__sub">{t("till.menuGroupsHint")}</p>
      <MenuGroupForm start={start} onSaved={onSaved} />
    </details>
  );
}

function MenuGroupForm({ start, onSaved }: { start: MenuGroup[]; onSaved: () => void }) {
  const [rows, setRows] = useState<GroupRow[]>(
    start.length ? start.map((g) => ({ ...g, target: g.targetPercent == null ? "" : String(g.targetPercent) })) : [{ code: "1", name: "" }],
  );
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<GroupRow>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  async function put(list: GroupRow[]) {
    setError(null);
    try {
      const menuGroups = list
        .filter((r) => r.name.trim() || r.code.trim())
        .map(({ target, targetPercent: _kept, ...r }) => ({
          ...r,
          // A row that never had its target typed leaves the saved one alone; empty text clears it.
          ...(target === undefined ? {} : { targetPercent: target.trim() === "" ? null : Number(target.replace(",", ".")) }),
        }));
      await api("/kitchen/tills/menu-groups", { method: "PUT", body: { menuGroups } });
      onSaved();
    } catch (err) {
      setError(said(err));
    }
  }
  const starter = () => [
    { code: "1", name: t("till.starterFood") },
    { code: "2", name: t("till.starterDrinks") },
    { code: "3", name: t("till.starterOther") },
  ];
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void put(rows);
      }}
    >
      {error ? <Notice tone="error">{error}</Notice> : null}
      {start.length === 0 ? (
        <Actions>
          <Button variant="secondary" onClick={() => void put(starter())}>
            {t("till.starterUse")}
          </Button>
        </Actions>
      ) : null}
      {rows.map((r, i) => (
        <div key={r.id ?? `new-${i}`} className="bo-group-row">
          <TextField label={t("till.menuGroupCode", { n: i + 1 })} value={r.code} onChange={(v) => set(i, { code: v })} />
          <TextField label={t("till.menuGroupName", { n: i + 1 })} value={r.name} onChange={(v) => set(i, { name: v })} />
          <TextField
            label={t("till.menuGroupTarget", { n: i + 1 })}
            hint={t("till.menuGroupTargetHint")}
            inputMode="decimal"
            value={r.target ?? ""}
            onChange={(v) => set(i, { target: v })}
          />
          <Button
            variant="secondary"
            onClick={() => setRows((list) => list.filter((_, j) => j !== i))}
            label={t("till.menuGroupTakeOffNamed", { n: i + 1 })}
          >
            {t("till.menuGroupTakeOff")}
          </Button>
        </div>
      ))}
      <Actions>
        <Button variant="secondary" onClick={() => setRows((list) => [...list, { code: "", name: "" }])}>
          {t("till.menuGroupAdd")}
        </Button>
        <Button type="submit">{t("till.menuGroupsSave")}</Button>
      </Actions>
    </form>
  );
}

function Dishes({ onSaved, stamp }: { onSaved: () => void; stamp: number }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<Products>(() => api<Products>("/kitchen/tills/products"), `till-dishes-${stamp}-${reload}`);
  return (
    <section aria-labelledby="till-dishes">
      <h2 className="fc-h2" id="till-dishes">
        {t("till.dishesTitle")}
      </h2>
      <p className="fc-line__sub">{t("till.dishesHint")}</p>
      <RecordGate record={record}>
        {(loaded) => (
          <DishForm
            key={`${stamp}-${reload}`}
            start={loaded!}
            onSaved={() => {
              setReload((n) => n + 1);
              onSaved();
            }}
          />
        )}
      </RecordGate>
    </section>
  );
}

interface TimedRow {
  id: string;
  menuItemId: string;
  dishName: string;
  label: string;
  channel: "dine_in" | "takeaway" | "delivery";
  days: number[];
  from: string;
  until: string;
  priceCents: number;
}
const dayName = (d: number) =>
  [t("till.day.1"), t("till.day.2"), t("till.day.3"), t("till.day.4"), t("till.day.5"), t("till.day.6"), t("till.day.7")][d - 1] ?? "";
const channelName = (c: TimedRow["channel"]) =>
  c === "dine_in" ? t("till.channel.dine_in") : c === "takeaway" ? t("till.channel.takeaway") : t("till.channel.delivery");

/** A price that holds on certain days and hours (contract 0.9.0). It only reaches a till through the next published menu version. */
function TimedPrices({ stamp }: { stamp: number }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<{ prices: TimedRow[] }>(
    () => api<{ prices: TimedRow[] }>("/kitchen/tills/timed-prices"),
    `till-timed-${stamp}-${reload}`,
  );
  const dishes = useRecord<Products>(() => api<Products>("/kitchen/tills/products"), `till-timed-dishes-${stamp}`);
  const [dish, setDish] = useState("");
  const [label, setLabel] = useState("");
  const [days, setDays] = useState<string[]>(["1", "2", "3", "4", "5"]);
  const [from, setFrom] = useState("17:00");
  const [until, setUntil] = useState("19:00");
  const [channel, setChannel] = useState<TimedRow["channel"]>("dine_in");
  const [price, setPrice] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** What a dish has now, as the list the server wants back (with ids, so what did not change is left alone). */
  const send = (all: TimedRow[], item: string, extra: Record<string, unknown>[]) =>
    api(`/kitchen/tills/products/${item}/timed-prices`, {
      method: "PUT",
      body: {
        prices: [
          ...all
            .filter((r) => r.menuItemId === item)
            .map((r) => ({
              id: r.id,
              label: r.label,
              channel: r.channel,
              days: r.days,
              from: r.from,
              until: r.until,
              priceCents: r.priceCents,
            })),
          ...extra,
        ],
      },
    });
  async function add(e: FormEvent, all: TimedRow[], item: string) {
    e.preventDefault();
    setProblem(null);
    setMessage(null);
    const cents = centsOf(price);
    if (!item) return setProblem(t("till.timedPickDish"));
    if (cents === null) return setProblem(t("till.timedBadPrice"));
    try {
      await send(all, item, [{ label, channel, days: days.map(Number), from, until, priceCents: cents }]);
      setMessage(t("till.timedSaved", { label: label.trim() }));
      setLabel("");
      setPrice("");
      setReload((n) => n + 1);
    } catch (err) {
      setProblem(said(err));
    }
  }
  async function remove(all: TimedRow[], row: TimedRow) {
    setProblem(null);
    setMessage(null);
    try {
      await api(`/kitchen/tills/products/${row.menuItemId}/timed-prices`, {
        method: "PUT",
        body: {
          prices: all
            .filter((r) => r.menuItemId === row.menuItemId && r.id !== row.id)
            .map((r) => ({
              id: r.id,
              label: r.label,
              channel: r.channel,
              days: r.days,
              from: r.from,
              until: r.until,
              priceCents: r.priceCents,
            })),
        },
      });
      setMessage(t("till.timedRemoved", { label: row.label }));
      setReload((n) => n + 1);
    } catch (err) {
      setProblem(said(err));
    }
  }
  return (
    <section aria-labelledby="till-timed">
      <h2 className="fc-h2" id="till-timed">
        {t("till.timedTitle")}
      </h2>
      <p className="fc-line__sub">{t("till.timedIntro")}</p>
      {message ? <Notice tone="info">{message}</Notice> : null}
      <RecordGate record={record}>
        {(loaded) => {
          const all = loaded!.prices;
          return (
            <>
              {all.length === 0 ? <p className="fc-line__sub">{t("till.timedNone")}</p> : null}
              {all.map((r) => (
                <div key={r.id}>
                  <Line
                    label={t("till.timedRow", { dish: r.dishName, label: r.label })}
                    sub={t("till.timedRowSub", {
                      days: r.days.map(dayName).join(", "),
                      from: r.from,
                      until: r.until,
                      channel: channelName(r.channel),
                    })}
                    value={euros(r.priceCents)}
                  />
                  <Actions>
                    <Button
                      variant="secondary"
                      onClick={() => void remove(all, r)}
                      label={t("till.timedRemoveNamed", { label: r.label, dish: r.dishName })}
                    >
                      {t("till.timedRemove")}
                    </Button>
                  </Actions>
                </div>
              ))}
              <RecordGate record={dishes}>
                {(known) => {
                  const options = known!.dishes.filter((d) => d.productCode).map((d) => ({ value: d.id, label: d.name }));
                  const item = options.some((o) => o.value === dish) ? dish : (options[0]?.value ?? "");
                  return (
                    <form onSubmit={(e) => void add(e, all, item)}>
                      <SelectField label={t("till.timedDish")} value={item} onChange={setDish} options={options} />
                      <TextField label={t("till.timedLabel")} hint={t("till.timedLabelHint")} value={label} onChange={setLabel} required />
                      <ToggleChips
                        label={t("till.timedDays")}
                        options={[1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: String(d), label: dayName(d) }))}
                        value={days}
                        onChange={setDays}
                      />
                      <TextField label={t("till.timedFrom")} type="time" value={from} onChange={setFrom} required />
                      <TextField
                        label={t("till.timedUntil")}
                        hint={t("till.timedUntilHint")}
                        type="time"
                        value={until}
                        onChange={setUntil}
                        required
                      />
                      <SelectField
                        label={t("till.timedChannel")}
                        value={channel}
                        onChange={(v) => setChannel(v as TimedRow["channel"])}
                        options={(["dine_in", "takeaway", "delivery"] as const).map((c) => ({ value: c, label: channelName(c) }))}
                      />
                      <TextField
                        label={t("till.timedPrice")}
                        hint={t("till.timedPriceHint")}
                        value={price}
                        onChange={setPrice}
                        required
                        error={problem ?? undefined}
                      />
                      <Actions>
                        <Button type="submit">{t("till.timedAdd")}</Button>
                      </Actions>
                    </form>
                  );
                }}
              </RecordGate>
            </>
          );
        }}
      </RecordGate>
    </section>
  );
}

function DishForm({ start, onSaved }: { start: Products; onSaved: () => void }) {
  const [typed, setTyped] = useState<Record<string, { code: string; menuGroupId: string }>>({});
  const [problem, setProblem] = useState<{ id: string | null; message: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Which dishes show their product code as a field: the number is given automatically, so only whoever wants another asks for it.
  const [editing, setEditing] = useState<string[]>([]);
  const [forAll, setForAll] = useState("");
  const now = (d: Dish) => typed[d.id] ?? { code: d.productCode ?? "", menuGroupId: d.menuGroupId ?? "" };
  const set = (d: Dish, patch: Partial<{ code: string; menuGroupId: string }>) =>
    setTyped((all) => ({ ...all, [d.id]: { ...now(d), ...patch } }));
  const changedOf = (d: Dish) => {
    const v = now(d);
    return {
      ...(v.code.trim() !== (d.productCode ?? "") ? { productCode: v.code.trim() } : {}),
      ...(v.menuGroupId !== (d.menuGroupId ?? "") ? { menuGroupId: v.menuGroupId || null } : {}),
    };
  };
  const waiting = start.dishes.filter((d) => Object.keys(changedOf(d)).length > 0);
  const without = start.dishes.filter((d) => !now(d).menuGroupId);
  // The dishes that still need a menu group come first, as they were when the list was read, so a row never jumps while it is being filled in.
  const ordered = [...start.dishes.filter((d) => !d.menuGroupId), ...start.dishes.filter((d) => d.menuGroupId)];

  /** Puts every dish that has no menu group into the chosen one: only on the screen, saved with Save. */
  function fillIn() {
    const add: Record<string, { code: string; menuGroupId: string }> = {};
    for (const d of without) add[d.id] = { ...now(d), menuGroupId: forAll };
    setTyped((all) => ({ ...all, ...add }));
    setForAll("");
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    setMessage(null);
    let done = 0;
    for (const d of waiting) {
      try {
        await api(`/kitchen/tills/products/${d.id}`, { method: "PUT", body: changedOf(d) });
        done++;
      } catch (err) {
        // The dishes before this one are saved; this one says why it is not.
        setProblem({ id: err instanceof ApiError && err.status === 400 ? d.id : null, message: said(err) });
        if (done > 0) setMessage(t("till.dishesSavedSome", { count: done }));
        return;
      }
    }
    onSaved();
  }
  if (start.dishes.length === 0) return <EmptyState>{t("till.noDishes")}</EmptyState>;
  const options = [
    { value: "", label: t("till.noMenuGroup") },
    ...start.menuGroups.map((x) => ({ value: x.id, label: `${x.code} ${x.name}` })),
  ];
  return (
    <form onSubmit={(e) => void save(e)}>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {problem && problem.id === null ? <Notice tone="error">{problem.message}</Notice> : null}
      {start.menuGroups.length === 0 ? <p className="fc-line__sub">{t("till.menuGroupsFirst")}</p> : null}
      {without.length > 0 && start.menuGroups.length > 0 ? (
        <div className="bo-group-row">
          <SelectField
            label={t("till.forAll", { count: without.length })}
            value={forAll}
            onChange={setForAll}
            options={[{ value: "", label: t("till.forAllChoose") }, ...options.slice(1)]}
          />
          <span />
          <Button variant="secondary" onClick={fillIn} disabled={!forAll}>
            {t("till.forAllApply", { count: without.length })}
          </Button>
        </div>
      ) : null}
      {ordered.map((d) => (
        <div key={d.id} className="bo-dish">
          <div className="bo-dish__name">
            <strong>{d.name}</strong>
            {d.category ? <span className="fc-line__sub">{d.category}</span> : null}
          </div>
          <SelectField
            label={t("till.menuGroupOf", { name: d.name })}
            value={now(d).menuGroupId}
            onChange={(v) => set(d, { menuGroupId: v })}
            options={options}
          />
          <div className="bo-dish__code">
            {d.codeFixed ? (
              <p className="fc-line__sub">{t("till.codeFixed", { code: d.productCode ?? "" })}</p>
            ) : editing.includes(d.id) || problem?.id === d.id ? (
              <TextField
                label={t("till.codeOf", { name: d.name })}
                value={now(d).code}
                onChange={(v) => set(d, { code: v })}
                error={problem?.id === d.id ? problem.message : undefined}
              />
            ) : (
              <>
                <p className="fc-line__sub">
                  {now(d).code.trim() ? t("till.codeShown", { code: now(d).code.trim() }) : t("till.codeAuto")}
                </p>
                <Button
                  variant="secondary"
                  onClick={() => setEditing((all) => [...all, d.id])}
                  label={t("till.codeChangeNamed", { name: d.name })}
                >
                  {t("till.codeChange")}
                </Button>
              </>
            )}
          </div>
        </div>
      ))}
      <Actions>
        <Button type="submit" disabled={waiting.length === 0}>
          {waiting.length === 0 ? t("till.dishesNothing") : t("till.dishesSave", { count: waiting.length })}
        </Button>
      </Actions>
    </form>
  );
}

function Publish({ sites, stamp }: { sites: Site[]; stamp: number }) {
  const [siteId, setSiteId] = useState(sites[0]?.id ?? "");
  const [reload, setReload] = useState(0);
  const record = useRecord<Versions>(
    () => api<Versions>(`/kitchen/menu-versions?siteId=${encodeURIComponent(siteId)}`),
    `till-versions-${siteId}-${stamp}-${reload}`,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const why = (r: string) => (r === "menu_group" ? t("till.needsMenuGroup") : r === "price" ? t("till.needsPrice") : t("till.needsVat"));
  async function publish() {
    setMessage(null);
    setError(null);
    try {
      const out = await api<{ version: { number: number; products: number }; isNew: boolean }>("/kitchen/menu-versions", {
        method: "POST",
        body: { siteId },
      });
      setMessage(
        out.isNew
          ? t("till.published", { number: out.version.number, count: out.version.products })
          : t("till.publishedSame", { number: out.version.number }),
      );
      setReload((n) => n + 1);
    } catch (e) {
      setError(said(e));
    }
  }
  if (!siteId) return null;
  return (
    <section aria-labelledby="till-publish">
      <h2 className="fc-h2" id="till-publish">
        {t("till.publishTitle")}
      </h2>
      <p className="fc-line__sub">{t("till.publishHint")}</p>
      {sites.length > 1 ? (
        <SelectField
          label={t("till.publishSite")}
          value={siteId}
          onChange={(v) => {
            setSiteId(v);
            setMessage(null);
          }}
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
        />
      ) : null}
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <RecordGate record={record}>
        {(loaded) => {
          const { versions, ready, leftOut } = loaded!;
          const last = versions[0];
          return (
            <>
              <p>{t("till.ready", { count: ready })}</p>
              {leftOut.length > 0 ? (
                <>
                  <p>{t("till.leftOut", { count: leftOut.length })}</p>
                  <ul>
                    {leftOut.map((d) => (
                      <li key={d.id}>{t("till.leftOutLine", { name: d.name, why: d.reasons.map(why).join(", ") })}</li>
                    ))}
                  </ul>
                </>
              ) : null}
              <p className="fc-line__sub">
                {last
                  ? t("till.lastVersion", { number: last.number, when: day(last.publishedAt), count: last.products })
                  : t("till.noVersion")}
              </p>
              <Actions>
                <Button onClick={() => void publish()} disabled={ready === 0}>
                  {t("till.publish")}
                </Button>
              </Actions>
            </>
          );
        }}
      </RecordGate>
    </section>
  );
}
