import { sql } from "kysely";
import type { Db } from "@foodcost/db";

/** Display names of people who are members of a company; ids of others are left out. */
export async function memberNames(db: Db, companyId: string, userIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)].slice(0, 500);
  if (!ids.length) return new Map();
  const { rows } = await sql<{ id: string; name: string }>`
    select u.id, u.name from memberships m join users u on u.id = m."userId"
    where m."organizationId" = ${companyId} and u.id in (${sql.join(ids)})`.execute(db.kysely);
  return new Map(rows.map((r) => [r.id, r.name]));
}

export interface Login {
  userId: string;
  name: string;
  email: string;
}
/** Everyone who can sign in to a company, by name: for linking a staff record to its login. */
export async function listLogins(db: Db, companyId: string): Promise<Login[]> {
  const { rows } = await sql<{ id: string; name: string; email: string }>`
    select u.id, u.name, u.email from memberships m join users u on u.id = m."userId"
    where m."organizationId" = ${companyId} order by u.name, u.id limit 500`.execute(db.kysely);
  return rows.map((r) => ({ userId: r.id, name: r.name, email: r.email }));
}
