import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Actions,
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
import { api, ApiError } from "../api.ts";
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
  chef: t("team.chefLikeACook"),
  viewer: t("team.canLookAtEverythingExceptStaff"),
});

interface Person {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  roles: string[];
  joinedAt: number;
  you: boolean;
}
interface Invitation {
  id: string;
  email: string;
  role: string;
  roles: string[];
  expiresAt: number;
  link: string;
  mail: { status: "sent" | "failed" | "off" | "unknown"; reason: string | null; language: string | null; at: number | null };
}
interface Team {
  /** The server has a mail host: invitations are mailed too. */
  mailOn?: boolean;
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
const nameOf = (team: Team, key: string) => ROLE_NAMES()[key] ?? team.roles.find((r) => r.key === key)?.name ?? key;
const namesOf = (team: Team, keys: string[]) => keys.map((k) => nameOf(team, k)).join(", ");

/** The roles to choose from: those this person may give, and any they hold now that they may not. */
const roleOptions = (team: Team, holds: string[]) =>
  team.roles
    .filter((r) => r.canGive || holds.includes(r.key))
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

/** Owners and admins: who works here, inviting people, roles, temporary passwords and removing people. */
export function TeamScreen({ company, go }: { company: string; go: (path: string) => void }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<string[]>(["cook"]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<Invitation | null>(null);
  const [mailLanguage, setMailLanguage] = useState("");
  const [reset, setReset] = useState<{ name: string; link: string; expiresAt: number } | null>(null);
  // A new link is shown selected, so it can be copied by hand where the browser won't copy for us.
  useEffect(() => {
    if (made) selectText(document.getElementById("invite-link"));
    else if (reset) selectText(document.getElementById("reset-link"));
  }, [made, reset, note]);
  const [open, setOpen] = useState<string | null>(null);
  const [newRole, setNewRole] = useState<string[]>([]);
  const [sure, setSure] = useState<string | null>(null);
  const [temp, setTemp] = useState<{ name: string; password: string } | null>(null);

  const load = useCallback(() => api<Team>("/kitchen/team").then(setTeam, (e: Error) => setError(e.message)), []);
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

  async function invite(e: FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    setBusy("invite");
    setError(null);
    try {
      const inv = await api<Invitation>("/kitchen/team/invitations", {
        method: "POST",
        body: { email, roles: role, ...(mailLanguage ? { language: mailLanguage } : {}) },
      });
      setMade(inv);
      setEmail("");
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.field) setFieldErrors({ [err.field]: err.message });
      else setError(err instanceof Error ? err.message : t("team.couldnTInviteThemTryAgain"));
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
      <Body>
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
              sub={t("team.since", { email: p.email, joinedAt: shortDate(p.joinedAt) })}
              value={namesOf(team, p.roles)}
            />
            {p.you ? null : open === p.id ? (
              <div className="team-panel">
                <ToggleChips
                  label={t("team.rolesFor", { name: p.name })}
                  options={roleOptions(team, p.roles)}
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
          <div className="fc-callout" role="status">
            <p>
              <strong>{t("team.invitationReadyFor", { email: made.email })}</strong>
            </p>
            <p className="fc-line__sub">{t("team.sendThemThisLinkItWorks", { expiresAt: shortDate(made.expiresAt) })}</p>
            <p id="invite-link" className="fc-code fc-code--wrap">
              {made.link}
            </p>
            <p className="fc-line__sub" role="status" data-mail={made.mail.status}>
              {mailLine(made, true)}
            </p>
            <Actions>
              <Button onClick={async () => setNote(await shareLink(made.link, company, () => setMade(made)))}>
                {t("team.sendTheLink")}
              </Button>
              <Button variant="secondary" onClick={() => setMade(null)}>
                {t("team.done")}
              </Button>
            </Actions>
          </div>
        ) : (
          <form onSubmit={invite} noValidate>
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
            {team.mailOn ? (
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
            <ToggleChips label={t("team.role")} options={roleOptions(team, [])} value={role} onChange={setRole} />
            {fieldErrors.roles ? <Notice tone="error">{fieldErrors.roles}</Notice> : null}
            <p className="fc-line__sub">
              {role
                .map((r) => ROLE_HINT()[r])
                .filter(Boolean)
                .join(" ")}
            </p>
            <Actions>
              <Button type="submit" disabled={busy != null}>
                {busy === "invite" ? t("team.makingTheLink") : t("team.makeAnInvitationLink")}
              </Button>
            </Actions>
          </form>
        )}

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
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("team.backToYourAccount")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
