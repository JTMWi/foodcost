import type { Context, Hono } from "hono";
import {
  listRoles,
  resetLinkForMember,
  resetMemberPassword,
  rolesOf,
  signInMethodsOf,
  checkGive,
  setInvitationRoles,
  setMemberRoles,
  TeamError,
  teamErrorFrom,
  type Access,
  type Auth,
  type StartApp,
  getCompanyApps,
} from "@foodcost/auth";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { invitePerson, personForLogin, listPositions, peopleOfInvitations, peopleToInvite, todayOf } from "@foodcost/staff";
import type { Mailer } from "@foodcost/mail";
import { removeDevicesOf } from "@foodcost/push";
import { inviteLanguage, inviteMailOf, sendInvitationMail, type InviteMailView } from "./invitation-mail.ts";
import type { SessionVars } from "./session.ts";
import { sayOf } from "./say.ts";

type Member = { userId: string; companyId: string; role: string; access: Access };
type Env = { Variables: { member: Member } & SessionVars };
interface Helpers {
  allowed: (c: Context<Env>, resource: "settings" | "people", action: string) => boolean;
  refuse: (c: Context<Env>) => Response;
  body: <T>(c: Context<Env>) => Promise<T>;
  /** Null when the password was typed in the last 10 minutes; otherwise the answer that asks for it. */
  passwordAgain: (c: Context<Env>) => Response | null;
  log: (c: Context<Env>, kind: string, detail?: Record<string, unknown> | null) => Promise<void>;
}

export interface TeamMemberView {
  id: string;
  userId: string;
  name: string;
  email: string;
  role: string;
  roles: string[];
  joinedAt: number;
  you: boolean;
  /** The person record joined to this login (ADR 0043), null when there is none. */
  person: { id: string; name: string } | null;
  /** How this login can sign in: a password, a provider such as Google, or both (ADR 0048). */
  signIn: { password: boolean; providers: string[] };
}
export interface InvitationView {
  id: string;
  email: string;
  role: string;
  roles: string[];
  expiresAt: number;
  link: string;
  /** How the invitation's mail went (see `InviteMailView`). */
  mail: InviteMailView;
  /** The person the invitation is for (ADR 0043); null for one made without a person. */
  person: { id: string; name: string } | null;
}

/** Link an invited person opens: the phone app's join screen. */
export const resetLink = (baseURL: string, token: string) => `${baseURL.replace(/\/+$/, "")}/#reset/${token}`;
export const invitationLink = (baseURL: string, id: string) => `${baseURL.replace(/\/+$/, "")}/#join/${id}`;

/**
 * The team under /api/kitchen/team: who works in the business, open
 * invitations (with the link to send, as the server sends no email),
 * role changes, removal and temporary passwords. Owners and admins only;
 * changing or removing someone, and resetting a password, need the password
 * typed again. Better Auth's organization plugin does the work and keeps its
 * own rules (only an owner makes an owner, a business keeps an owner).
 */
export function teamRoutes(
  app: Hono<Env>,
  db: Db,
  auth: Auth,
  baseURL: string,
  h: Helpers,
  mail: { mailer: Mailer | null; productName: string; startApp?: StartApp } = { mailer: null, productName: "Foodcost" },
) {
  /** The names an invitation mail needs: who invites and which business. */
  const senderOf = async (c: Context<Env>) => {
    const m = c.get("member");
    const { members } = await auth.api.listMembers({ headers: headers(c), query: { organizationId: m.companyId, limit: 500 } });
    const company = await auth.api.getFullOrganization({ headers: headers(c), query: { organizationId: m.companyId } });
    return {
      inviter: members.find((x) => x.userId === m.userId)?.user.name ?? mail.productName,
      company: company?.name ?? mail.productName,
    };
  };
  const headers = (c: Context<Env>) => c.req.raw.headers;
  const fail = (c: Context<Env>, e: unknown) => {
    if (e instanceof InputError)
      return c.json({ error: e.message, field: e.field, ...sayOf(e) }, /^(Only an owner|You can't give)/.test(e.message) ? 403 : 400);
    const err = teamErrorFrom(e);
    return c.json({ error: err.message, field: err.field }, err.status);
  };
  /** The roles a request asks for (`roles` list, or the older single `role`), checked against what the giver may give. */
  const roleCheck = (c: Context<Env>, input: { roles?: unknown; role?: unknown }) =>
    checkGive(db, c.get("member").companyId, c.get("member").access, input.roles ?? input.role);

  app.get("/team", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const m = c.get("member");
    try {
      const [{ members }, invitations] = await Promise.all([
        auth.api.listMembers({ headers: headers(c), query: { organizationId: m.companyId, limit: 500 } }),
        auth.api.listInvitations({ headers: headers(c), query: { organizationId: m.companyId } }),
      ]);
      const now = Date.now();
      // Who has a person record, and whether this business plans shifts at all (otherwise there is nothing to add them to).
      const { staffByLogin, shiftsOn } = await withCompany(db, m.companyId, async (s) => ({
        staffByLogin: new Map(
          (await s.selectFrom("staff").select(["id", "display_name", "user_id"]).where("user_id", "is not", null).execute()).map((r) => [
            r.user_id as string,
            { id: r.id, name: r.display_name },
          ]),
        ),
        shiftsOn: (await getCompanyApps(s, mail.startApp)).shifts,
      }));
      const methods = await signInMethodsOf(
        db,
        members.map((x) => x.userId),
      );
      const people: TeamMemberView[] = members
        .map((x) => ({
          id: x.id,
          userId: x.userId,
          name: x.user.name,
          email: x.user.email,
          role: x.role,
          roles: rolesOf(x.role),
          joinedAt: new Date(x.createdAt).getTime(),
          you: x.userId === m.userId,
          person: staffByLogin.get(x.userId) ?? null,
          signIn: methods.get(x.userId) ?? { password: false, providers: [] },
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      const pending = invitations.filter((i) => i.status === "pending" && new Date(i.expiresAt).getTime() > now);
      const noted = await inviteMailOf(
        db,
        m.companyId,
        pending.map((i) => i.id),
        mail.mailer !== null,
      );
      const persons = await withCompany(db, m.companyId, (s) =>
        peopleOfInvitations(
          s,
          pending.map((i) => i.id),
        ),
      );
      const open: InvitationView[] = pending.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        roles: rolesOf(i.role),
        expiresAt: new Date(i.expiresAt).getTime(),
        link: invitationLink(baseURL, i.id),
        mail: noted.get(i.id)!,
        person: persons.get(i.id) ?? null,
      }));
      return c.json({
        mailOn: mail.mailer !== null,
        shiftsOn,
        members: people,
        invitations: open,
        roles: (await listRoles(db, m.companyId)).map((r) => ({
          key: r.key,
          name: r.name,
          builtIn: r.builtIn,
          canGive: (r.key !== "owner" || m.access.isOwner) && r.switches.every((s) => m.access.switches.has(s)),
        })),
      });
    } catch (e) {
      return fail(c, e);
    }
  });

  /** Whoever may send invitations: owners and admins (`settings write`), and anyone a business gave `team invite` (ADR 0043). */
  const mayInvite = (c: Context<Env>) => h.allowed(c, "settings", "write") || h.allowed(c, "people", "invite");

  /** What the invite form offers: the roles this person may give, the people with no way to sign in yet, and the positions in their reach. */
  app.get("/team/invite-options", async (c) => {
    if (!mayInvite(c)) return h.refuse(c);
    const m = c.get("member");
    try {
      const roles = (await listRoles(db, m.companyId)).map((r) => ({
        key: r.key,
        name: r.name,
        builtIn: r.builtIn,
        canGive: (r.key !== "owner" || m.access.isOwner) && r.switches.every((s) => m.access.switches.has(s)),
      }));
      const { people, positions, everyone } = await withCompany(db, m.companyId, async (s) => ({
        people: await peopleToInvite(s),
        positions: await listPositions(s),
        everyone: await s
          .selectFrom("staff")
          .select(["id", "display_name", "user_id"])
          .where("archived_at", "is", null)
          .orderBy("display_name")
          .execute(),
      }));
      const reach = m.access.plan;
      return c.json({
        mailOn: mail.mailer !== null,
        roles,
        people,
        // Who the new person may report to, and which of them is the inviter (the default).
        managers: everyone.map((p) => ({ id: p.id, name: p.display_name })),
        me: everyone.find((p) => p.user_id === m.userId)?.id ?? null,
        // Someone who plans only some positions can only put new people in those.
        positions: positions.filter((p) => reach.all || reach.positions.includes(p.id)).map((p) => ({ id: p.id, name: p.name })),
      });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.post("/team/invitations", async (c) => {
    if (!mayInvite(c)) return h.refuse(c);
    const input = await h.body<{
      email?: unknown;
      role?: unknown;
      roles?: unknown;
      language?: unknown;
      name?: unknown;
      phone?: unknown;
      positionIds?: unknown;
      staffId?: unknown;
      newPerson?: unknown;
      managerId?: unknown;
    }>(c);
    try {
      const email = String(input.email ?? "")
        .trim()
        .toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
        throw new TeamError("Enter their email address, like sam@example.com.", 400, "email");
      const give = await roleCheck(c, input);
      if (give.big) {
        const again = h.passwordAgain(c);
        if (again) return again;
      }
      const m = c.get("member");
      // Without `staff write`, new people can only be put in the positions the inviter plans for.
      if (
        Array.isArray(input.positionIds) &&
        !m.access.plan.all &&
        input.positionIds.some((p) => !m.access.plan.positions.includes(String(p)))
      )
        throw new InputError("Some of those positions are outside the ones you plan for. Ask an owner.", "positionIds");
      // The sign-in library only knows its own role names: it makes the invitation, then our own write sets the roles.
      const made = await auth.api.createInvitation({
        headers: headers(c),
        body: { email, role: "cook", organizationId: m.companyId },
      });
      let person: { id: string; name: string } | null = null;
      try {
        await setInvitationRoles(db, m.companyId, made.id, give.keys);
        const ctx = { userId: m.userId, source: "app" as const, batchId: crypto.randomUUID() };
        // Without shift planning there are no person records to make: the invitation is only a login, as before.
        const shiftsOn = (await withCompany(db, m.companyId, (s) => getCompanyApps(s, mail.startApp))).shifts;
        if (shiftsOn)
          person = await withCompany(db, m.companyId, async (s) =>
            invitePerson(
              s,
              ctx,
              {
                invitationId: made.id,
                invitedBy: m.userId,
                email,
                name: input.name,
                phone: input.phone,
                positionIds: input.positionIds,
                staffId: input.staffId,
                newPerson: input.newPerson,
                managerId: input.managerId,
              },
              { today: await todayOf(s) },
            ),
          );
      } catch (e) {
        // Never leave the invitation behind with the role it was made with, or without the person it was for.
        await auth.api.cancelInvitation({ headers: headers(c), body: { invitationId: made.id } }).catch(() => undefined);
        throw e;
      }
      const link = invitationLink(baseURL, made.id);
      // The mail is a courtesy: whatever happens to it, the invitation stands and the link is on the screen.
      let noted: InviteMailView = { status: "off", reason: null, language: null, at: null };
      if (mail.mailer) {
        noted = await sendInvitationMail(db, mail.mailer, {
          companyId: m.companyId,
          id: made.id,
          email: made.email,
          ...(await senderOf(c)),
          product: mail.productName,
          url: link,
          language: await inviteLanguage(db, m.companyId, m.userId, input.language),
        });
      }
      return c.json(
        {
          id: made.id,
          email: made.email,
          role: give.keys.join(","),
          roles: give.keys,
          expiresAt: new Date(made.expiresAt).getTime(),
          link,
          mail: noted,
          person,
        },
        201,
      );
    } catch (e) {
      return fail(c, e);
    }
  });

  /** Sends the mail of an open invitation again (after a failure, or in another language). */
  app.post("/team/invitations/:id/resend", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const input = await h.body<{ language?: unknown }>(c);
    try {
      const m = c.get("member");
      if (!mail.mailer) throw new InputError("This server has no mail host yet, so it can't send mail. Send the link by hand.");
      const id = c.req.param("id");
      const found = (await auth.api.listInvitations({ headers: headers(c), query: { organizationId: m.companyId } })).find(
        (i) => i.id === id && i.status === "pending" && new Date(i.expiresAt).getTime() > Date.now(),
      );
      if (!found) throw new InputError("That invitation is no longer open.");
      const noted = await sendInvitationMail(db, mail.mailer, {
        companyId: m.companyId,
        id,
        email: found.email,
        ...(await senderOf(c)),
        product: mail.productName,
        url: invitationLink(baseURL, id),
        language: await inviteLanguage(db, m.companyId, m.userId, input.language),
      });
      return c.json(noted);
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/team/invitations/:id", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    try {
      await auth.api.cancelInvitation({ headers: headers(c), body: { invitationId: c.req.param("id") } });
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.patch("/team/members/:id", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    const input = await h.body<{ role?: unknown; roles?: unknown }>(c);
    try {
      const give = await roleCheck(c, input);
      const target = await memberOf(c, c.req.param("id"));
      if (rolesOf(target.role).includes("owner") && !c.get("member").access.isOwner)
        throw new TeamError("Only an owner can change an owner's role.", 403);
      if (target.userId === c.get("member").userId) throw new TeamError("You can't change your own role. Ask another owner.", 400);
      await setMemberRoles(db, c.get("member").companyId, target.id, give.keys);
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });

  app.delete("/team/members/:id", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    try {
      const target = await memberOf(c, c.req.param("id"));
      if (rolesOf(target.role).includes("owner") && !c.get("member").access.isOwner)
        throw new TeamError("Only an owner can remove an owner.", 403);
      if (target.userId === c.get("member").userId) throw new TeamError("You can't remove yourself here. Ask another owner or admin.", 400);
      await auth.api.removeMember({ headers: headers(c), body: { memberIdOrEmail: target.id, organizationId: c.get("member").companyId } });
      // Their phones get no more notifications from this business (ADR 0033).
      await withCompany(db, c.get("member").companyId, (s) => removeDevicesOf(s, target.userId));
      return c.json({ ok: true });
    } catch (e) {
      return fail(c, e);
    }
  });

  /** A temporary password for someone who forgot theirs; shown once, to pass on in person. */
  app.post("/team/members/:id/reset-password", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    const m = c.get("member");
    try {
      const out = await resetMemberPassword(auth, db, {
        companyId: m.companyId,
        actorRole: m.role,
        actorUserId: m.userId,
        memberId: c.req.param("id"),
      });
      await h.log(c, "password.reset_by_admin", { userId: out.userId, email: out.email });
      return c.json({ password: out.password });
    } catch (e) {
      return fail(c, e);
    }
  });

  /** Gives a member who has no person record one (ADR 0043, phase 4), joined to their login. */
  app.post("/team/members/:id/person", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    try {
      const m = c.get("member");
      const target = await memberOf(c, c.req.param("id"));
      const ctx = { userId: m.userId, source: "app" as const, batchId: crypto.randomUUID() };
      const made = await withCompany(db, m.companyId, async (s) => {
        if (!(await getCompanyApps(s, mail.startApp)).shifts)
          throw new InputError("Shift planning is switched off, so there are no people to add them to.");
        return personForLogin(
          s,
          ctx,
          { userId: target.userId, name: target.user.name, email: target.user.email },
          { today: await todayOf(s) },
        );
      });
      await h.log(c, "team.person_added", { userId: target.userId, staffId: made.id });
      return c.json(made, 201);
    } catch (e) {
      return fail(c, e);
    }
  });

  /** A one-time link to choose a new password (works for an hour), to pass on by hand: the server sends no email. */
  app.post("/team/members/:id/reset-link", async (c) => {
    if (!h.allowed(c, "settings", "write")) return h.refuse(c);
    const again = h.passwordAgain(c);
    if (again) return again;
    const m = c.get("member");
    try {
      const out = await resetLinkForMember(auth, db, {
        companyId: m.companyId,
        actorRole: m.role,
        actorUserId: m.userId,
        memberId: c.req.param("id"),
      });
      await h.log(c, "password.reset_link_made", { userId: out.userId, email: out.email });
      return c.json({ link: resetLink(baseURL, out.token), expiresAt: out.expiresAt });
    } catch (e) {
      return fail(c, e);
    }
  });

  async function memberOf(c: Context<Env>, id: string) {
    const { members } = await auth.api.listMembers({
      headers: headers(c),
      query: { organizationId: c.get("member").companyId, limit: 500 },
    });
    const found = members.find((x) => x.id === id);
    if (!found) throw new TeamError("That person isn't in this business any more.", 404);
    return found;
  }
}
