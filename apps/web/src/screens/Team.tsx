import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { shortDate } from "../format.ts";

export const ROLE_NAMES: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  cook: "Cook (no prices)",
  viewer: "Viewer (read only)",
};
const ROLE_HINT: Record<string, string> = {
  owner: "Everything, including other owners and closing the business.",
  admin: "Everything except owners: team, backups, settings.",
  manager: "Prices, recipes, menu, stock and orders. No team or backups.",
  cook: "Recipes and stock counts. Never sees prices or costs.",
  viewer: "Can look at everything except staff data, changes nothing.",
};

interface Person {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  joinedAt: number;
  you: boolean;
}
interface Invitation {
  id: string;
  email: string;
  role: string;
  expiresAt: number;
  link: string;
}
interface Team {
  members: Person[];
  invitations: Invitation[];
  roles: string[];
}

/** Copies the link, or opens the phone's share sheet where there is one. */
async function shareLink(link: string, company: string): Promise<string> {
  const nav = navigator as Navigator & { share?: (d: { title: string; text: string; url: string }) => Promise<void> };
  if (nav.share) {
    try {
      await nav.share({
        title: `Join ${company} on Foodcost`,
        text: `You're invited to ${company} on Foodcost. Open this link to make your account:`,
        url: link,
      });
      return "Shared.";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "";
    }
  }
  try {
    await navigator.clipboard.writeText(link);
    return "Link copied. Paste it in a message to them.";
  } catch {
    return "Couldn't copy it here. Press and hold the link to copy it.";
  }
}

/** Owners and admins: who works here, inviting people, roles, temporary passwords and removing people. */
export function TeamScreen({ company, go }: { company: string; go: (path: string) => void }) {
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("cook");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<Invitation | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [newRole, setNewRole] = useState("");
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
      setError(e instanceof Error ? e.message : "That didn't work. Try again.");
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
      const inv = await api<Invitation>("/kitchen/team/invitations", { method: "POST", body: { email, role } });
      setMade(inv);
      setEmail("");
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.field) setFieldErrors({ [err.field]: err.message });
      else setError(err instanceof Error ? err.message : "Couldn't invite them. Try again.");
    } finally {
      setBusy(null);
    }
  }

  if (!team) return <Body>{error ? <Notice tone="error">{error}</Notice> : <p>Loading…</p>}</Body>;
  return (
    <>
      <ScreenHeader kicker={company} title="Team" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {note ? <Notice>{note}</Notice> : null}
        {temp ? (
          <div className="fc-callout" role="status">
            <p>
              <strong>Temporary password for {temp.name}</strong>
            </p>
            <p className="fc-code">{temp.password}</p>
            <p className="fc-line__sub">
              Give it to them in person or by phone, not in a group chat. They're signed out everywhere and sign in with it; ask them to
              change it under You, Password. It isn't shown again.
            </p>
            <Actions>
              <Button variant="secondary" onClick={() => setTemp(null)}>
                Done
              </Button>
            </Actions>
          </div>
        ) : null}

        <h2 className="fc-h2">People ({team.members.length})</h2>
        {team.members.map((p) => (
          <div key={p.id} className="team-person">
            <Line
              label={
                <strong>
                  {p.name}
                  {p.you ? " (you)" : ""}
                </strong>
              }
              sub={`${p.email}, since ${shortDate(p.joinedAt)}`}
              value={ROLE_NAMES[p.role] ?? p.role}
            />
            {p.you ? null : open === p.id ? (
              <div className="team-panel">
                <SelectField
                  label={`Role for ${p.name}`}
                  value={newRole}
                  onChange={setNewRole}
                  options={(team.roles.includes(p.role) ? team.roles : [p.role, ...team.roles]).map((r) => ({
                    value: r,
                    label: ROLE_NAMES[r] ?? r,
                  }))}
                />
                <p className="fc-line__sub">{ROLE_HINT[newRole] ?? ""}</p>
                <Actions>
                  <Button
                    disabled={busy != null || newRole === p.role}
                    onClick={() =>
                      act(`role-${p.id}`, async () => {
                        await api(`/kitchen/team/members/${p.id}`, { method: "PATCH", body: { role: newRole } });
                        setNote(`${p.name} is now ${(ROLE_NAMES[newRole] ?? newRole).toLowerCase()}.`);
                        setOpen(null);
                        await load();
                      })
                    }
                  >
                    {busy === `role-${p.id}` ? "Saving…" : "Change role"}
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
                    Forgot their password? Make a temporary one
                  </Button>
                  {sure === p.id ? (
                    <Button
                      disabled={busy != null}
                      onClick={() =>
                        act(`rm-${p.id}`, async () => {
                          await api(`/kitchen/team/members/${p.id}`, { method: "DELETE" });
                          setNote(
                            `${p.name} was removed and can't open ${company} any more. Their past work stays. Invite them again if that was a mistake.`,
                          );
                          setOpen(null);
                          setSure(null);
                          await load();
                        })
                      }
                    >
                      {busy === `rm-${p.id}` ? "Removing…" : `Yes, remove ${p.name}`}
                    </Button>
                  ) : (
                    <Button variant="secondary" disabled={busy != null} onClick={() => setSure(p.id)}>
                      Remove from the team
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setOpen(null);
                      setSure(null);
                    }}
                  >
                    Close
                  </Button>
                </Actions>
              </div>
            ) : (
              <Button
                variant="secondary"
                onClick={() => {
                  setOpen(p.id);
                  setNewRole(p.role);
                  setSure(null);
                }}
              >
                Change {p.name}
              </Button>
            )}
          </div>
        ))}

        <h2 className="fc-h2">Invite someone</h2>
        {made ? (
          <div className="fc-callout" role="status">
            <p>
              <strong>Invitation ready for {made.email}</strong>
            </p>
            <p className="fc-line__sub">Send them this link. It works once, for this address, until {shortDate(made.expiresAt)}.</p>
            <p className="fc-code fc-code--wrap">{made.link}</p>
            <Actions>
              <Button onClick={async () => setNote(await shareLink(made.link, company))}>Send the link</Button>
              <Button variant="secondary" onClick={() => setMade(null)}>
                Done
              </Button>
            </Actions>
          </div>
        ) : (
          <form onSubmit={invite} noValidate>
            <TextField
              label="Their email"
              type="email"
              value={email}
              onChange={setEmail}
              inputMode="email"
              autoComplete="off"
              error={fieldErrors.email}
              required
            />
            <SelectField
              label="Role"
              value={role}
              onChange={setRole}
              error={fieldErrors.role}
              options={team.roles.map((r) => ({ value: r, label: ROLE_NAMES[r] ?? r }))}
            />
            <p className="fc-line__sub">{ROLE_HINT[role]}</p>
            <Actions>
              <Button type="submit" disabled={busy != null}>
                {busy === "invite" ? "Making the link…" : "Make an invitation link"}
              </Button>
            </Actions>
          </form>
        )}

        {team.invitations.length ? (
          <>
            <h2 className="fc-h2">Waiting to join</h2>
            {team.invitations.map((i) => (
              <div key={i.id} className="team-person">
                <Line
                  label={<strong>{i.email}</strong>}
                  sub={`Link works until ${shortDate(i.expiresAt)}`}
                  value={ROLE_NAMES[i.role] ?? i.role}
                />
                <Actions>
                  <Button variant="secondary" onClick={async () => setNote(await shareLink(i.link, company))}>
                    Send the link again
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={busy != null}
                    onClick={() =>
                      act(`cancel-${i.id}`, async () => {
                        await api(`/kitchen/team/invitations/${i.id}`, { method: "DELETE" });
                        setNote(`The invitation for ${i.email} is cancelled; its link no longer works.`);
                        await load();
                      })
                    }
                  >
                    Cancel invitation
                  </Button>
                </Actions>
              </div>
            ))}
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("account")}>
            Back to your account
          </Button>
        </Actions>
      </Body>
    </>
  );
}
