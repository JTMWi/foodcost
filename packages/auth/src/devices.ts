import { createHash, randomBytes } from "node:crypto";
import { withCompany, type Db } from "@foodcost/db";

/**
 * Kitchen screens, till tablets and terminals sign in with a long random
 * token instead of a person's password. The token is shown once when the
 * device is added; only its SHA-256 is stored, so a database leak does not
 * hand out working tokens.
 */
export type DeviceKind = "kds" | "pos" | "terminal" | "other";

export interface DeviceIdentity {
  companyId: string;
  deviceId: string;
  siteId: string;
  kind: DeviceKind;
  name: string;
}

const PREFIX = "fcd_";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export async function addDevice(
  db: Db,
  companyId: string,
  input: { siteId: string; kind: DeviceKind; name: string },
  now: number = Date.now(),
): Promise<{ deviceId: string; token: string }> {
  const name = input.name.trim();
  if (!name || name.length > 80) throw new Error("Give the device a name of 1 to 80 characters.");
  const deviceId = crypto.randomUUID();
  const token = PREFIX + randomBytes(32).toString("base64url");
  await withCompany(db, companyId, async (s) => {
    // The site must belong to this company; withCompany limits the lookup to it.
    const site = await s.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst();
    if (!site) throw new Error("That site does not exist in this company.");
    await s
      .insertInto("devices", {
        id: deviceId,
        site_id: input.siteId,
        kind: input.kind,
        name,
        created_at: now,
        last_seen_at: null,
        revoked_at: null,
      })
      .execute();
  });
  await db.kysely
    .insertInto("device_tokens")
    .values({
      token_hash: hash(token),
      prefix: token.slice(0, PREFIX.length + 6),
      company_id: companyId,
      device_id: deviceId,
      created_at: now,
      revoked_at: null,
    })
    .execute();
  return { deviceId, token };
}

/** Finds the device a token belongs to, or null for unknown or revoked tokens. */
export async function verifyDeviceToken(db: Db, token: string, now: number = Date.now()): Promise<DeviceIdentity | null> {
  if (!token.startsWith(PREFIX) || token.length > 100) return null;
  const row = await db.kysely
    .selectFrom("device_tokens")
    .select(["company_id", "device_id"])
    .where("token_hash", "=", hash(token))
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  if (!row) return null;
  return withCompany(db, row.company_id, async (s) => {
    const device = await s
      .selectFrom("devices")
      .select(["id", "site_id", "kind", "name"])
      .where("id", "=", row.device_id)
      .where("revoked_at", "is", null)
      .executeTakeFirst();
    if (!device) return null;
    await s.updateTable("devices").set({ last_seen_at: now }).where("id", "=", device.id).execute();
    return { companyId: row.company_id, deviceId: device.id, siteId: device.site_id, kind: device.kind, name: device.name };
  });
}

export async function revokeDevice(db: Db, companyId: string, deviceId: string, now: number = Date.now()): Promise<boolean> {
  const updated = await withCompany(db, companyId, (s) =>
    s.updateTable("devices").set({ revoked_at: now }).where("id", "=", deviceId).where("revoked_at", "is", null).executeTakeFirst(),
  );
  if (Number(updated.numUpdatedRows) === 0) return false;
  await db.kysely
    .updateTable("device_tokens")
    .set({ revoked_at: now })
    .where("company_id", "=", companyId)
    .where("device_id", "=", deviceId)
    .execute();
  return true;
}
