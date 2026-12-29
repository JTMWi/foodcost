import { sql } from "kysely";
import type { Db } from "@foodcost/db";

/** How a login can sign in (ADR 0048): with a password, with a provider such as Google, or both. */
export interface SignInMethods {
  password: boolean;
  /** Provider ids (`google`), in the order they were linked. */
  providers: string[];
}

/** The sign-in methods of some logins (a login with no account row at all has neither). */
export async function signInMethodsOf(db: Db, userIds: string[]): Promise<Map<string, SignInMethods>> {
  const out = new Map<string, SignInMethods>();
  for (const id of userIds) out.set(id, { password: false, providers: [] });
  if (userIds.length === 0) return out;
  const { rows } = await sql<{ userId: string; providerId: string }>`
    select "userId", "providerId" from accounts where "userId" in (${sql.join(userIds)}) order by "createdAt", id`.execute(db.kysely);
  for (const r of rows) {
    const m = out.get(r.userId);
    if (!m) continue;
    if (r.providerId === "credential") m.password = true;
    else if (!m.providers.includes(r.providerId)) m.providers.push(r.providerId);
  }
  return out;
}

/** True when the login has a provider and no password: it can only get in through the provider. */
export function providerOnly(m: SignInMethods | undefined): boolean {
  return Boolean(m && !m.password && m.providers.length > 0);
}
