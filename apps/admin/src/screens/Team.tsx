import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Arranged,
  Body,
  Button,
  Line,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  ToggleChips,
  copyText,
  productName,
  textsOf,
  dateLocale,
  languageName,
} from "@foodcost/ui";
import { api, ApiError, type Apps } from "../api.ts";
import { roleShown } from "../hub.ts";
import { shortDate } from "../format.ts";
import en from "../locales/en/team.json";

const t = textsOf("admin", en);

export const ROLE_NAMES = (): Record<string, string> => ({
  owner: t("team.owner"),
  admin: t("team.admin"),
  manager: t("team.manager"),
  cook: t("team.cookNoPrices"),
  kitchen_help: t("team.kitchenHelpNoPrices"),
  front_of_house: t("team.frontOfHouse"),
  rental_staff: t("team.rentalStaff"),
  chef: t("team.chefNoPrices"),
  viewer: t("team.viewerReadOnly"),
});
const ROLE_HINT = (): Record<string, string> => ({
  owner: t("team.everythingIncludingOtherOwnersAndClosing"),
  admin: t("team.everythingExceptOwnersTeamBackupsSettings"),
  manager: t("team.pricesRecipesMenuStockAndOrders"),
  cook: t("team.recipesAndStockCountsNeverSees"),
  kitchen_help: t("team.theSameAsACook"),
  front_of_house: t("team.frontOfHouseHint"),
  rental_staff: t("team.rentalStaffHint"),
  chef: t("team.chefLikeACook"),
  viewer: t("team.canLookAtEverythingExceptStaff"),
});

const PROVIDER_NAMES: Record<string, string> = { google: "Google" };
/** "Signs in with a password", "... with Google" or both, for the person's line; nothing when the server did not say. */
function signInLine(s: Person["signIn"]): string | null {
  if (!s || (!s.password && s.providers.length === 0)) return null;
  const provider = s.providers.map((p) => PROVIDER_NAMES[p] ?? p).join(", ");
  if (s.password && provider) return t("team.signInBoth", { provider });
  return s.password ? t("team.signInPassword") : t("team.signInProvider", { provider });
}

interface Person {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  roles: string[];
  joinedAt: number;
  you: boolean;
  /** The person record joined to this login (ADR 0043); null when there is none. */
  person?: { id: string; name: string } | null;
  /** How this login can sign in (ADR 0048). */
  signIn?: { password: boolean; providers: string[] };
}
interface Invitation {
  id: string;
  email: string;
  role: string;
  roles: string[];
  expiresAt: number;
  link: string;
  mail: { status: "sent" | "failed" | "off" | "unknown"; reason: string | null; language: string | null; at: number | null };
  /** The person the invitation is for (they were made with it, or picked); null for an invitation made without one. */
  person?: { id: string; name: string } | null;
}
/** What the invite form offers this person: roles they may give, people with no way to sign in yet, positions, possible managers. */
interface InviteOptions {
  mailOn: boolean;
  roles: { key: string; name: string | null; builtIn: boolean; canGive: boolean }[];
  people: { id: string; name: string; email: string | null }[];
  positions: { id: string; name: string }[];
  managers: { id: string; name: string }[];
  me: string | null;
}
interface Team {
  /** The server has a mail host: invitations are mailed too. */
  mailOn?: boolean;
  /** Shift planning is on, so a member without a person can be added as one. */
  shiftsOn?: boolean;
  members: Person[];
  invitations: Invitation[];
  roles: { key: string; name: string | null; builtIn: boolean; canGive: boolean }[];
}

/** One sentence on how an invitation's email went. */
const mailLine = (i: Invitation, long: boolean) => {
  const m = i.mail;
  if (m.status === "sent") return long ? t("team.mailSentTo", { email: i.email }) : t("team.mailSentShort", { at: shortDate(m.at ?? 0) });
  if (m.status === "failed")
    return long ? t("team.mailFailed", { reason: m.reason ?? "" }) : t("team.mailFailedShort", { reason: m.reason ?? "" });
  return m.status === "off" ? t("team.mailOff") : t("team.mailUnknown");
};

/** The name of a role, ready-made or the business's own. */
const nameOf = (team: { roles: Team["roles"] }, key: string) => ROLE_NAMES()[key] ?? team.roles.find((r) => r.key === key)?.name ?? key;
const namesOf = (team: Team, keys: string[]) => keys.map((k) => nameOf(team, k)).join(", ");

/** The parts the business uses, so the roles of a part that is off are not offered; null (not read yet or not readable) offers all. */
function useApps(): Apps | null {
  const [apps, setApps] = useState<Apps | null>(null);
  useEffect(() => {
    void api<Apps>("/kitchen/apps").then(setApps, () => undefined);
  }, []);
  return apps;
}

/** The roles to choose from: those this person may give, and any they hold now that they may not. */
const roleOptions = (team: { roles: Team["roles"] }, holds: string[], apps: Apps | null) =>
  team.roles
    .filter((r) => (r.canGive && roleShown(r.key, apps)) || holds.includes(r.key))
    .map((r) => ({ value: r.key, label: nameOf(team, r.key), disabled: !r.canGive }));

/** Copies the link, or opens the phone's share sheet where there is one. */
async function shareLink(link: string, company: string, show: () => void): Promise<string> {
  const nav = navigator as Navigator & { share?: (d: { title: string; text: string; url: string }) => Promise<void> };
  if (nav.share) {
    try {
      await nav.share({
        title: t("team.joinOnFoodcost", { company, product: productName() }),
        text: t("team.youReInvitedToOnFoodcost", { company, product: productName() }),
        url: link,
      });
      return t("team.shared");
    } catch (e) {
      if ((e as Error).name === "AbortError") return "";
    }
  }
  if (await copyText(link)) return t("team.linkCopiedPasteItInA");
  // Nothing copied (plain http): show the link, selected, and say how to copy it on this kind of screen.
  show();
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  return touch ? t("team.couldnTCopyItHerePress") : t("team.couldnTCopyItHereCopy");
}

/** Selects the text of an element, so Ctrl+C or Cmd+C copies it. */
function selectText(el: HTMLElement | null) {
  const sel = window.getSelection();
  if (!el || !sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The invitation that was just made: its link to send, and how its mail went. */
function InviteMade({ made, company, onDone }: { made: Invitation; company: string; onDone: () => void }) {
  const [note, setNote] = useState<string | null>(null);
  const [shown, setShown] = useState(0);
  useEffect(() => {
    selectText(document.getElementById("invite-link"));
  }, [made, shown]);
  return (
    <div className="fc-callout" role="status">
      <p>
        <strong>{t("team.invitationReadyFor", { email: made.email })}</strong>
      </p>
      {made.person ? <p className="fc-line__sub">{t("team.personMade", { name: made.person.name })}</p> : null}
      <p className="fc-line__sub">{t("team.sendThemThisLinkItWorks", { expiresAt: shortDate(made.expiresAt) })}</p>
      <p id="invite-link" className="fc-code fc-code--wrap">
        {made.link}
      </p>
      <p className="fc-line__sub" role="status" data-mail={made.mail.status}>
        {mailLine(made, true)}
      </p>
      {note ? <Notice toast>{note}</Notice> : null}
      <Actions>
        <Button onClick={async () => setNote(await shareLink(made.link, company, () => setShown((n) => n + 1)))}>
          {t("team.sendTheLink")}
        </Button>
        <Button variant="secondary" onClick={onDone}>
          {t("team.done")}
        </Button>
      </Actions>
    </div>
  );
}

/**
 * The invitation form (ADR 0043): an email address, and, if the inviter likes, a name, a phone number and positions. The person record is
 * made with the invitation, so nobody links a login to a person by hand. Someone already in the list can be picked instead.
 */
function InviteForm({ options, onMade, start }: { options: InviteOptions; onMade: (inv: Invitation) => void; start?: string | undefined }) {
  const apps = useApps();
  // Coming from a person's page: that person is chosen and their address filled in.
  const first = options.people.find((p) => p.id === start);
  const [email, setEmail] = useState(first?.email ?? "");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [existing, setExisting] = useState(first?.id ?? "");
  const [role, setRole] = useState<string[]>(["cook"]);
  const [positionIds, setPositionIds] = useState<string[]>([]);
  const [managerId, setManagerId] = useState("");
  const [different, setDifferent] = useState<string[]>([]);
  const [mailLanguage, setMailLanguage] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function pick(id: string) {
    setExisting(id);
    const person = options.people.find((p) => p.id === id);
    if (person?.email) setEmail(person.email);
  }

  async function invite(e: FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    setBusy(true);
    setError(null);
    try {
      const inv = await api<Invitation>("/kitchen/team/invitations", {
        method: "POST",
        body: {
          email,
          roles: role,
          ...(mailLanguage ? { language: mailLanguage } : {}),
          ...(existing
            ? { staffId: existing }
            : {
                ...(name.trim() ? { name } : {}),
                ...(phone.trim() ? { phone } : {}),
                ...(positionIds.length ? { positionIds } : {}),
                ...(managerId ? { managerId } : {}),
                ...(different.length ? { newPerson: true } : {}),
              }),
        },
      });
      setEmail("");
      setName("");
      setPhone("");
      setExisting("");
      setPositionIds([]);
      onMade(inv);
    } catch (err) {
      if (err instanceof ApiError && err.field) setFieldErrors({ [err.field]: err.message });
      else setError(err instanceof Error ? err.message : t("team.couldnTInviteThemTryAgain"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={invite} noValidate>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {options.people.length ? (
        <SelectField
          label={t("team.whoIsThis")}
          value={existing}
          onChange={pick}
          hint={t("team.whoIsThisHint")}
          options={[{ value: "", label: t("team.aNewPerson") }, ...options.people.map((p) => ({ value: p.id, label: p.name }))]}
        />
      ) : null}
      <TextField
        label={t("team.theirEmail")}
        type="email"
        value={email}
        onChange={setEmail}
        inputMode="email"
        autoComplete="off"
        error={fieldErrors.email}
        required
      />
      {existing ? null : (
        <>
          <TextField
            label={t("team.theirName")}
            value={name}
            onChange={setName}
            autoComplete="off"
            hint={t("team.theirNameHint")}
            error={fieldErrors.name}
          />
          {fieldErrors.name ? (
            <ToggleChips
              label={t("team.differentPerson")}
              options={[{ value: "yes", label: t("team.differentPersonYes") }]}
              value={different}
              onChange={setDifferent}
            />
          ) : null}
          <TextField
            label={t("team.theirPhone")}
            type="tel"
            value={phone}
            onChange={setPhone}
            inputMode="tel"
            autoComplete="off"
            error={fieldErrors.phone}
          />
          {options.positions.length ? (
            <ToggleChips
              label={t("team.theirPositions")}
              options={options.positions.map((p) => ({ value: p.id, label: p.name }))}
              value={positionIds}
              onChange={setPositionIds}
            />
          ) : null}
          {fieldErrors.positionIds ? <Notice tone="error">{fieldErrors.positionIds}</Notice> : null}
          {options.managers.length ? (
            <SelectField
              label={t("team.theirManager")}
              value={managerId}
              onChange={setManagerId}
              hint={options.me ? t("team.theirManagerHintMe") : t("team.theirManagerHintNone")}
              options={[
                { value: "", label: options.me ? t("team.managerMe") : t("team.managerNobody") },
                ...options.managers.filter((m) => m.id !== options.me).map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          ) : null}
        </>
      )}
      {options.mailOn ? (
        <SelectField
          label={t("team.mailLanguage")}
          value={mailLanguage}
          onChange={setMailLanguage}
          options={[
            { value: "", label: t("team.mailLanguageOwn") },
            ...["en", "nl", "fr"].map((code) => ({ value: code, label: languageName(code) })),
          ]}
        />
      ) : null}
      <ToggleChips label={t("team.role")} options={roleOptions(options, [], apps)} value={role} onChange={setRole} />
      {fieldErrors.roles ? <Notice tone="error">{fieldErrors.roles}</Notice> : null}
      <p className="fc-line__sub">
        {role
          .map((r) => ROLE_HINT()[r])
          .filter(Boolean)
          .join(" ")}
      </p>
      <Actions>
        <Button type="submit" disabled={busy}>
          {busy ? t("team.makingTheLink") : t("team.makeAnInvitationLink")}
        </Button>
      </Actions>
    </form>
  );
}

/** For people who may invite but not run the team (a manager): the invitation form alone. */
export function InviteScreen({ company, person }: { company: string; person?: string | undefined }) {
  const [options, setOptions] = useState<InviteOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Invitation | null>(null);
  const load = useCallback(
    () => api<InviteOptions>("/kitchen/team/invite-options").then(setOptions, (e: Error) => setError(e.message)),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <>
      <ScreenHeader kicker={company} title={t("team.inviteSomeone")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {!options ? (
          error ? null : (
            <p>{t("team.loading")}</p>
          )
        ) : made ? (
          <InviteMade made={made} company={company} onDone={() => setMade(null)} />
        ) : (
          <InviteForm
            options={options}
            start={person}
            onMade={(inv) => {
              setMade(inv);
              void load();
            }}
          />
        )}
      </Body>
    </>
  );
}

/** Owners and admins: who works here, inviting people, roles, temporary passwords and removing people. */
export function TeamScreen({ company, person }: { company: string; person?: string | undefined }) {
  const apps = useApps();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [options, setOptions] = useState<InviteOptions | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<Invitation | null>(null);
  const [reset, setReset] = useState<{ name: string; link: string; expiresAt: number } | null>(null);
  // A new link is shown selected, so it can be copied by hand where the browser won't copy for us.
  useEffect(() => {
    if (reset) selectText(document.getElementById("reset-link"));
  }, [reset, note]);
  const [open, setOpen] = useState<string | null>(null);
  const [newRole, setNewRole] = useState<string[]>([]);
  const [sure, setSure] = useState<string | null>(null);
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null);

  const load = useCallback(() => {
    void api<InviteOptions>("/kitchen/team/invite-options").then(setOptions, () => undefined);
    return api<Team>("/kitchen/team").then(setTeam, (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(key: string, fn: () => Promise<void>) {
    setBusy(key);
    setError(null);
    setNote(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("team.thatDidnTWorkTryAgain"));
    } finally {
      setBusy(null);
    }
  }

  if (!team)
    return (
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("team.loading")}</p>
        )}
      </Body>
    );
  return (
    <>
      <ScreenHeader kicker={company} title={t("team.team")} />
      <Arranged kind="backOffice" page="list">
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {note ? <Notice toast>{note}</Notice> : null}
        {reset ? (
          <div className="fc-callout" role="status">
            <p>
              <strong>{t("team.resetLinkFor", { name: reset.name })}</strong>
            </p>
            <p id="reset-link" className="fc-code fc-code--wrap">
              {reset.link}
            </p>
            <p className="fc-line__sub">
              {t("team.resetLinkWorksOnce", {
                expiresAt: new Date(reset.expiresAt).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" }),
              })}
            </p>
            <Actions>
              <Button
                onClick={async () =>
                  setNote(
                    (await copyText(reset.link))
                      ? t("team.linkCopiedPasteItInA")
                      : t(window.matchMedia?.("(pointer: coarse)").matches ? "team.couldnTCopyItHerePress" : "team.couldnTCopyItHereCopy"),
                  )
                }
              >
                {t("team.copyTheLink")}
              </Button>
              <Button variant="secondary" onClick={() => setReset(null)}>
                {t("team.done")}
              </Button>
            </Actions>
          </div>
        ) : null}
        {temp ? (
          <div className="fc-callout" role="status">
            <p>
              <strong>{t("team.temporaryPasswordFor", { name: temp.name })}</strong>
            </p>
            <p className="fc-code">{temp.password}</p>
            <p className="fc-line__sub">{t("team.giveItToThemInPerson")}</p>
            <Actions>
              <Button variant="secondary" onClick={() => setTemp(null)}>
                {t("team.done")}
              </Button>
            </Actions>
          </div>
        ) : null}

        <h2 className="fc-h2">{t("team.people", { length: team.members.length })}</h2>
        {team.members.map((p) => (
          <div key={p.id} className="team-person">
            <Line
              label={<strong>{p.you ? t("team.you", { name: p.name }) : p.name}</strong>}
              sub={[t("team.since", { email: p.email, joinedAt: shortDate(p.joinedAt) }), signInLine(p.signIn)].filter(Boolean).join(" · ")}
              value={namesOf(team, p.roles)}
            />
            {team.shiftsOn && p.person === null ? (
              <p className="fc-line__sub">
                {t("team.noPerson")}{" "}
                <Button
                  variant="secondary"
                  disabled={busy != null}
                  onClick={() =>
                    act(`person-${p.id}`, async () => {
                      await api(`/kitchen/team/members/${p.id}/person`, { method: "POST" });
                      setNote(t("team.personAdded", { name: p.name }));
                      await load();
                    })
                  }
                >
                  {busy === `person-${p.id}` ? t("team.saving") : t("team.addAsPerson", { name: p.name })}
                </Button>
              </p>
            ) : null}
            {p.you ? null : open === p.id ? (
              <div className="team-panel">
                <ToggleChips
                  label={t("team.rolesFor", { name: p.name })}
                  options={roleOptions(team, p.roles, apps)}
                  value={newRole}
                  onChange={setNewRole}
                />
                <p className="fc-line__sub">
                  {newRole
                    .map((r) => ROLE_HINT()[r])
                    .filter(Boolean)
                    .join(" ")}
                </p>
                <Actions>
                  <Button
                    disabled={busy != null || newRole.length === 0 || newRole.join() === p.roles.join()}
                    onClick={() =>
                      act(`role-${p.id}`, async () => {
                        await api(`/kitchen/team/members/${p.id}`, { method: "PATCH", body: { roles: newRole } });
                        setNote(t("team.isNow", { name: p.name, toLowerCase: namesOf(team, newRole).toLowerCase() }));
                        setOpen(null);
                        await load();
                      })
                    }
                  >
                    {busy === `role-${p.id}` ? t("team.saving") : t("team.changeRole")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy != null}
                    onClick={() =>
                      act(`pw-${p.id}`, async () => {
                        const { password } = await api<{ password: string }>(`/kitchen/team/members/${p.id}/reset-password`, {
                          method: "POST",
                        });
                        setTemp({ name: p.name, password });
                        setOpen(null);
                      })
                    }
                  >
                    {t("team.forgotTheirPasswordMakeATemporary")}
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy != null}
                    onClick={() =>
                      act(`link-${p.id}`, async () => {
                        const out = await api<{ link: string; expiresAt: number }>(`/kitchen/team/members/${p.id}/reset-link`, {
                          method: "POST",
                        });
                        setReset({ name: p.name, ...out });
                        setOpen(null);
                      })
                    }
                  >
                    {t("team.makeAResetLink")}
                  </Button>
                  {sure === p.id ? (
                    <Button
                      disabled={busy != null}
                      onClick={() =>
                        act(`rm-${p.id}`, async () => {
                          await api(`/kitchen/team/members/${p.id}`, { method: "DELETE" });
                          setNote(t("team.wasRemovedAndCanTOpen", { name: p.name, company }));
                          setOpen(null);
                          setSure(null);
                          await load();
                        })
                      }
                    >
                      {busy === `rm-${p.id}` ? t("team.removing") : t("team.yesRemove", { name: p.name })}
                    </Button>
                  ) : (
                    <Button variant="secondary" disabled={busy != null} onClick={() => setSure(p.id)}>
                      {t("team.removeFromTheTeam")}
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOpen(null);
                      setSure(null);
                    }}
                  >
                    {t("team.close")}
                  </Button>
                </Actions>
              </div>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(p.id);
                  setNewRole(p.roles);
                  setSure(null);
                }}
              >
                {t("team.change", { name: p.name })}
              </Button>
            )}
          </div>
        ))}

        <h2 className="fc-h2">{t("team.inviteSomeone")}</h2>
        {made ? (
          <InviteMade made={made} company={company} onDone={() => setMade(null)} />
        ) : options ? (
          <InviteForm
            options={options}
            start={person}
            onMade={(inv) => {
              setMade(inv);
              void load();
            }}
          />
        ) : null}

        {team.invitations.length ? (
          <>
            <h2 className="fc-h2">{t("team.waitingToJoin")}</h2>
            {team.invitations.map((i) => (
              <div key={i.id} className="team-person">
                <Line
                  label={<strong>{i.email}</strong>}
                  sub={t("team.linkWorksUntil", { expiresAt: shortDate(i.expiresAt) })}
                  value={namesOf(team, i.roles)}
                />
                <p className="fc-line__sub" data-mail={i.mail.status}>
                  {mailLine(i, false)}
                </p>
                <Actions>
                  <Button variant="secondary" onClick={async () => setNote(await shareLink(i.link, company, () => setMade(i)))}>
                    {t("team.sendTheLinkAgain")}
                  </Button>
                  {team.mailOn ? (
                    <Button
                      variant="secondary"
                      disabled={busy != null}
                      onClick={() =>
                        act(`resend-${i.id}`, async () => {
                          const out = await api<Invitation["mail"]>(`/kitchen/team/invitations/${i.id}/resend`, {
                            method: "POST",
                            body: {},
                          });
                          setNote(mailLine({ ...i, mail: out }, true));
                          await load();
                        })
                      }
                    >
                      {t("team.sendEmailAgain")}
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    disabled={busy != null}
                    onClick={() =>
                      act(`cancel-${i.id}`, async () => {
                        await api(`/kitchen/team/invitations/${i.id}`, { method: "DELETE" });
                        setNote(t("team.theInvitationForIsCancelledIts", { email: i.email }));
                        await load();
                      })
                    }
                  >
                    {t("team.cancelInvitation")}
                  </Button>
                </Actions>
              </div>
            ))}
          </>
        ) : null}
      </Arranged>
    </>
  );
}
