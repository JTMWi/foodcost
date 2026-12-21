import { randomBytes, randomInt } from "node:crypto";
import { sql } from "kysely";
import type { Db } from "@foodcost/db";
import type { Auth } from "./auth.ts";
import { accessFor, loadStoredRoles, rolesOf } from "./access.ts";
import { ROLE_NAMES } from "./roles.ts";

/** Roles a person can be given in the app. Only an owner hands out "owner". */
export const TEAM_ROLES = ROLE_NAMES;

/** A team change was refused for a reason the person can act on; the message is meant to be shown. */
export class TeamError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  readonly field: string | null;
  constructor(message: string, status: 400 | 403 | 404 | 409 = 400, field: string | null = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export interface InvitationInfo {
  email: string;
  role: string;
  companyName: string;
  inviterName: string;
  expiresAt: number;
  /** The names of roles this business made, by key; ready-made roles are named by the screen. */
  roleNames: Record<string, string>;
}

/**
 * What an invitation link is for, so the person opening it sees which business invited them
 * and signs up with the right address. The id is the secret in the link (32 random characters);
 * only open, unexpired invitations answer.
 */
export async function invitationInfo(db: Db, id: string, now: number = Date.now()): Promise<InvitationInfo | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return null;
  const { rows } = await sql<{
    email: string;
    role: string;
    expiresAt: string | Date;
    company: string;
    inviter: string | null;
    companyId: string;
  }>`
    select i.email, i.role, i."organizationId" as "companyId", i."expiresAt", c.name as company, u.name as inviter
    from invitations i join companies c on c.id = i."organizationId" left join users u on u.id = i."inviterId"
    where i.id = ${id} and i.status = 'pending'`.execute(db.kysely);
  const r = rows[0];
  if (!r) return null;
  const expiresAt = new Date(r.expiresAt).getTime();
  if (!(expiresAt > now)) return null;
  const stored = await loadStoredRoles(db, r.companyId, rolesOf(r.role));
  const roleNames = Object.fromEntries([...stored].map(([key, row]) => [key, row.name]));
  return { email: r.email, role: r.role, companyName: r.company, inviterName: r.inviter ?? "", expiresAt, roleNames };
}

/** The invitations of one business that this address has accepted (newest first): which of them named a person is a company table's to say. */
export async function acceptedInvitationIds(db: Db, companyId: string, email: string): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    select id from invitations
    where "organizationId" = ${companyId} and lower(email) = ${email.trim().toLowerCase()} and status = 'accepted'
    order by "expiresAt" desc limit 20`.execute(db.kysely);
  return rows.map((r) => r.id);
}

/** Whether an account exists for this address (only asked for the address an open invitation names). */
export async function accountExists(db: Db, email: string): Promise<boolean> {
  const { rows } = await sql<{
    n: number | string;
  }>`select count(*) as n from users where lower(email) = ${email.trim().toLowerCase()}`.execute(db.kysely);
  return Number(rows[0]?.n ?? 0) > 0;
}

const WORDS = [
  "apple",
  "basil",
  "bread",
  "butter",
  "carrot",
  "cheese",
  "cherry",
  "cocoa",
  "coffee",
  "cream",
  "garlic",
  "ginger",
  "honey",
  "lemon",
  "mango",
  "maple",
  "melon",
  "mint",
  "olive",
  "onion",
  "orange",
  "paprika",
  "peach",
  "pepper",
  "plum",
  "potato",
  "radish",
  "salmon",
  "sesame",
  "spinach",
  "sugar",
  "thyme",
  "tomato",
  "vanilla",
  "walnut",
  "yogurt",
];
/** A temporary password: four kitchen words and two digits, easy to read out and type on a phone. */
export function temporaryPassword(): string {
  const words = Array.from({ length: 4 }, () => WORDS[randomInt(WORDS.length)]);
  return `${words.join("-")}-${randomInt(10, 100)}`;
}

/**
 * An owner or admin sets a new temporary password for someone in their business who forgot theirs.
 * Only for people who work in this business alone: an admin here must not be able to take over an
 * account that also opens another business. Signs the person out everywhere.
 */
export async function resetMemberPassword(
  auth: Auth,
  db: Db,
  input: { companyId: string; actorRole: string; actorUserId: string; memberId: string },
): Promise<{ password: string; userId: string; email: string }> {
  const target = await resetTarget(db, input);
  const ctx = await auth.$context;
  const password = temporaryPassword();
  const hash = await ctx.password.hash(password);
  if (await ctx.internalAdapter.findCredentialAccount(target.userId)) await ctx.internalAdapter.updatePassword(target.userId, hash);
  else
    await ctx.internalAdapter.createAccount({ userId: target.userId, providerId: "credential", accountId: target.userId, password: hash });
  await ctx.internalAdapter.deleteUserSessions(target.userId);
  return { password, userId: target.userId, email: target.email };
}

/** Who may have their password reset by whom: the same rules for a temporary password and for a reset link. */
async function resetTarget(
  db: Db,
  input: { companyId: string; actorRole: string; actorUserId: string; memberId: string },
): Promise<{ userId: string; role: string; email: string }> {
  const { rows } = await sql<{ userId: string; role: string; email: string }>`
    select m."userId", m.role, u.email from memberships m join users u on u.id = m."userId"
    where m.id = ${input.memberId} and m."organizationId" = ${input.companyId}`.execute(db.kysely);
  const target = rows[0];
  if (!target) throw new TeamError("That person isn't in this business any more.", 404);
  if (target.userId === input.actorUserId) throw new TeamError("Change your own password under Admin, Password.", 400);
  // A person may hold several roles ("owner,chef"), so the roles are read one by one, never compared as one text.
  const targetRoles = rolesOf(target.role);
  const actorRoles = rolesOf(input.actorRole);
  if (targetRoles.includes("owner") && !actorRoles.includes("owner"))
    throw new TeamError("Only an owner can reset an owner's password.", 403);
  // A new password is a way into the account: nobody gets into an account that may do more than their own (ADR 0027).
  const stored = await loadStoredRoles(db, input.companyId, [...new Set([...targetRoles, ...actorRoles])]);
  const mine = accessFor(input.actorRole, stored).switches;
  if ([...accessFor(target.role, stored).switches].some((s) => !mine.has(s)))
    throw new TeamError("This person has rights you don't have yourself, so you can't reset their password. Ask an owner.", 403);
  const { rows: others } = await sql<{ n: number | string }>`
    select count(*) as n from memberships where "userId" = ${target.userId} and "organizationId" <> ${input.companyId}`.execute(db.kysely);
  if (Number(others[0]?.n ?? 0) > 0) {
    throw new TeamError(
      "This person also works in another business, so only they can change their password. They can sign in and change it under Password, on the last tab of the app.",
      409,
    );
  }
  return target;
}

/** How long a reset link works. */
export const RESET_LINK_MINUTES = 60;

/**
 * A one-time token for choosing a new password, in Better Auth's own table for it: the person opens the link,
 * types a new password, and Better Auth's `/reset-password` checks the token, sets the password, uses the token up
 * and signs them out everywhere. Nothing is sent: whoever made the link passes it on.
 */
async function makeResetToken(auth: Auth, userId: string, now: number): Promise<{ token: string; expiresAt: number }> {
  const ctx = await auth.$context;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = now + RESET_LINK_MINUTES * 60_000;
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(expiresAt),
  });
  return { token, expiresAt };
}

/** An owner or admin makes a reset link for someone in their business (same rules as a temporary password). */
export async function resetLinkForMember(
  auth: Auth,
  db: Db,
  input: { companyId: string; actorRole: string; actorUserId: string; memberId: string },
  now: number = Date.now(),
): Promise<{ token: string; expiresAt: number; userId: string; email: string }> {
  const target = await resetTarget(db, input);
  return { ...(await makeResetToken(auth, target.userId, now)), userId: target.userId, email: target.email };
}

/**
 * For whoever runs the server (the command in the container): a reset link for any account by its address.
 * Having the server's own data is the proof, so an owner who is locked out gets back in without anyone to ask.
 */
export async function resetLinkForEmail(
  auth: Auth,
  db: Db,
  email: string,
  now: number = Date.now(),
): Promise<{ token: string; expiresAt: number; userId: string; email: string }> {
  const { rows } = await sql<{
    id: string;
    email: string;
  }>`select id, email from users where lower(email) = ${email.trim().toLowerCase()}`.execute(db.kysely);
  const user = rows[0];
  if (!user) throw new TeamError(`No account has the address ${email.trim()}.`, 404);
  return { ...(await makeResetToken(auth, user.id, now)), userId: user.id, email: user.email };
}

/** Turns a Better Auth refusal into a message for the person (its own messages are written for developers). */
export function teamErrorFrom(e: unknown): TeamError {
  if (e instanceof TeamError) return e;
  const err = e as { status?: string; statusCode?: number; body?: { code?: string; message?: string }; message?: string };
  const code = err.body?.code ?? "";
  const known: Record<string, [string, 400 | 403 | 404 | 409]> = {
    USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION: ["This person is already in your team.", 409],
    USER_IS_ALREADY_INVITED_TO_THIS_ORGANIZATION: [
      "This address already has an open invitation. Copy its link below, or cancel it and invite again.",
      409,
    ],
    YOU_ARE_NOT_ALLOWED_TO_INVITE_USER_WITH_THIS_ROLE: ["Only an owner can invite another owner.", 403],
    YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION: ["Your role can't invite people. Ask an owner or admin.", 403],
    YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER: ["Your role can't change this person's role.", 403],
    YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER: ["Your role can't remove this person.", 403],
    YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER: ["A business needs at least one owner. Make someone else owner first.", 409],
    YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER: ["A business needs at least one owner. Make someone else owner first.", 409],
    MEMBER_NOT_FOUND: ["That person isn't in this business any more.", 404],
    INVITATION_NOT_FOUND: ["That invitation was already used or cancelled.", 404],
  };
  const hit = known[code];
  if (hit) return new TeamError(hit[0], hit[1]);
  const status = err.statusCode === 403 ? 403 : err.statusCode === 404 ? 404 : 400;
  return new TeamError(err.body?.message || err.message || "That didn't work. Try again.", status);
}
