import { InputError, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { setManagers } from "./managers.ts";
import { addPerson, updatePerson } from "./people.ts";

/**
 * An invitation that carries its person (ADR 0043). The manager types an email address and, if they like, a name, a phone number and
 * positions; the person record and the invitation are made together, and the login that accepts the invitation is joined to exactly that
 * record. Nobody links anything by hand, and nothing private goes through here: details such as a national number are typed later by the
 * invited person themselves, after they have signed in.
 */
export interface InvitePersonInput {
  /** The invitation's own id (the sign-in library's table has no room for the person). */
  invitationId: string;
  /** The login that sends the invitation. */
  invitedBy: string;
  email: string;
  name?: unknown;
  phone?: unknown;
  positionIds?: unknown;
  /** An existing person to invite, instead of making one. */
  staffId?: unknown;
  /** Make a new person even though someone of that name is here without a login. */
  newPerson?: unknown;
  /** The new person's main manager (a person id); the inviter's own record when left out. */
  managerId?: unknown;
}

export interface InvitedPerson {
  id: string;
  name: string;
  /** False when an existing person was invited. */
  created: boolean;
}

const same = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** The name a person gets when the inviter typed none: what stands before the @ (they put their own name in the form after signing in). */
const nameFromEmail = (email: string) => email.split("@")[0]!.slice(0, 100) || email;

/**
 * Makes or picks the person an invitation is for and remembers it. Throws `InputError` (message shown to the person) when the invitation
 * would be for someone who already signs in, or when a person of that name is already here without a login and `newPerson` is not set.
 */
export async function invitePerson(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: InvitePersonInput,
  opts: { today: string; now?: number },
): Promise<InvitedPerson> {
  const email = input.email.trim().toLowerCase();
  const rows = await scope.selectFrom("staff").select(["id", "display_name", "email", "user_id", "archived_at"]).execute();
  const live = rows.filter((r) => r.archived_at == null);

  let found = null as (typeof rows)[number] | null;
  let created = false;
  if (typeof input.staffId === "string" && input.staffId) {
    found = live.find((r) => r.id === input.staffId) ?? null;
    if (!found) throw new InputError("That person isn't in the list any more.", "staffId");
  } else {
    // Someone typed in earlier with this address and no login is the person meant; one that already signs in is not to be invited again.
    const byEmail = live.filter((r) => same(r.email, email));
    const without = byEmail.filter((r) => r.user_id == null);
    if (without.length === 1) found = without[0]!;
    else if (byEmail.length && !without.length)
      throw new InputError(`${byEmail[0]!.display_name} already has this email address and signs in. No invitation is needed.`, "email");
  }

  if (found) {
    if (found.user_id) throw new InputError(`${found.display_name} already signs in. No invitation is needed.`, "email");
    if (found.email && !same(found.email, email))
      throw new InputError(
        `${found.display_name} has the email address ${found.email}. Invite that address, or change it on their page first.`,
        "email",
      );
    if (!found.email) await updatePerson(scope, ctx, found.id, { email }, { today: opts.today });
  } else {
    const name = text(input.name) || nameFromEmail(email);
    if (!input.newPerson && text(input.name)) {
      const twin = live.find((r) => r.user_id == null && same(r.display_name, name));
      if (twin)
        throw new InputError(
          `${twin.display_name} is already in the list without a way to sign in. Pick them from the list, or tick that this is a different person.`,
          "name",
        );
    }
    const id = await addPerson(
      scope,
      ctx,
      { name, email, phone: input.phone, positionIds: input.positionIds },
      { today: opts.today, ...(opts.now !== undefined ? { now: opts.now } : {}) },
    );
    found = { id, display_name: name, email, user_id: null, archived_at: null };
    created = true;
    // The inviter is the main manager unless the form names someone else.
    const asked = typeof input.managerId === "string" && input.managerId ? input.managerId : null;
    const main = asked ?? live.find((r) => r.user_id === input.invitedBy)?.id ?? null;
    if (main) await setManagers(scope, ctx, id, { main });
  }

  await scope
    .insertInto("invitation_people", {
      id: input.invitationId,
      staff_id: found.id,
      invited_by: input.invitedBy,
      created_at: opts.now ?? Date.now(),
    })
    .execute();
  return { id: found.id, name: found.display_name, created };
}

/** The person each of these invitations is for: invitation id to person id and name. */
export async function peopleOfInvitations(scope: CompanyScope, ids: string[]): Promise<Map<string, { id: string; name: string }>> {
  if (!ids.length) return new Map();
  const rows = await scope
    .selectFrom("invitation_people")
    .innerJoin("staff", "staff.id", "invitation_people.staff_id")
    .select(["invitation_people.id as invitation", "staff.id as staffId", "staff.display_name as name"])
    .where("invitation_people.id", "in", ids)
    .execute();
  return new Map(rows.map((r) => [r.invitation, { id: r.staffId, name: r.name }]));
}

/** The people who have no way to sign in yet and are not archived, for choosing whom to invite. */
export async function peopleToInvite(scope: CompanyScope): Promise<{ id: string; name: string; email: string | null }[]> {
  const rows = await scope
    .selectFrom("staff")
    .select(["id", "display_name", "email"])
    .where("user_id", "is", null)
    .where("archived_at", "is", null)
    .orderBy("display_name")
    .execute();
  return rows.map((r) => ({ id: r.id, name: r.display_name, email: r.email }));
}

/**
 * Joins a login to the person its invitation named. `acceptedInvitations` lists the ids of the invitations this login accepted (read by the
 * caller, as the sign-in library's table is not company data). Does nothing when the login already has a person, when none of the
 * invitations names one, or when that person got another login in the meantime; the email address match then still applies.
 */
export async function linkInvitedLogin(
  scope: CompanyScope,
  ctx: ChangeContext,
  login: { userId: string },
  acceptedInvitations: () => Promise<string[]>,
): Promise<string | null> {
  const mine = await scope.selectFrom("staff").select("id").where("user_id", "=", login.userId).executeTakeFirst();
  if (mine) return null;
  const ids = await acceptedInvitations();
  if (!ids.length) return null;
  const named = await scope
    .selectFrom("invitation_people")
    .innerJoin("staff", "staff.id", "invitation_people.staff_id")
    .select(["staff.id as staffId", "staff.display_name as name", "staff.user_id as userId", "staff.archived_at as archivedAt"])
    .where("invitation_people.id", "in", ids)
    .orderBy("invitation_people.created_at", "desc")
    .execute();
  const open = named.find((r) => r.userId == null && r.archivedAt == null);
  if (!open) return null;
  await updateRow(scope, ctx, "staff", open.staffId, { user_id: login.userId }, `Person ${open.name}`);
  return open.staffId;
}

/**
 * Gives a login that has no person one (ADR 0043, phase 4): the people who joined before invitations carried a person, or while shift
 * planning was off. A live person without a login and with the same email address is joined to it; otherwise a new person is made from
 * the login's name and email. Throws `InputError` when the login already has a person.
 */
export async function personForLogin(
  scope: CompanyScope,
  ctx: ChangeContext,
  login: { userId: string; name: string; email: string },
  opts: { today: string; now?: number },
): Promise<InvitedPerson> {
  const rows = await scope.selectFrom("staff").select(["id", "display_name", "email", "user_id", "archived_at"]).execute();
  const mine = rows.find((r) => r.user_id === login.userId);
  if (mine) throw new InputError(`${mine.display_name} is already a person in the list.`);
  const match = rows.find((r) => r.archived_at == null && r.user_id == null && same(r.email, login.email));
  if (match) {
    await updateRow(scope, ctx, "staff", match.id, { user_id: login.userId }, `Person ${match.display_name}`);
    return { id: match.id, name: match.display_name, created: false };
  }
  const name = login.name.trim().slice(0, 100) || nameFromEmail(login.email);
  const id = await addPerson(scope, ctx, { name, userId: login.userId, email: login.email }, opts);
  return { id, name, created: true };
}
