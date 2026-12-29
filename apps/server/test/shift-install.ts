import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAuth, migrateAuth, type Auth, type AuthConfig, type StartApp } from "@foodcost/auth";
import { connect, migrateToLatest, type Db, type Sealer } from "@foodcost/db";
import type { Mailer } from "@foodcost/mail";
import type { PartnerPost } from "@foodcost/partners";
import type { Pusher } from "@foodcost/push";
import { createApp } from "../src/app.ts";

/* A server with one business (owner, manager, cook) for the shift planning tests. */
export const BASE = "http://localhost:3000";
export const PASSWORD = "correct horse battery staple";
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

export interface Install {
  db: Db;
  auth: Auth;
  app: ReturnType<typeof createApp>;
  companyId: string;
  owner: string;
  manager: string;
  cook: string;
  /** May read the roster and nothing more. */
  viewer: string;
  /** A chef (the rights of a cook) and kitchen help (the lowest level for tasks). */
  chef: string;
  help: string;
  userIds: Record<string, string>;
  call(path: string, cookie: string, method?: string, body?: unknown): Promise<Response>;
}
export const dir = mkdtempSync(join(tmpdir(), "fc-shifts-"));
mkdirSync(join(dir, "shifts", "assets"), { recursive: true });
writeFileSync(join(dir, "shifts", "index.html"), "<!doctype html><title>Shifts</title>");
mkdirSync(join(dir, "web"), { recursive: true });
writeFileSync(join(dir, "web", "index.html"), "<!doctype html><title>Foodcost</title>");

export async function install(
  startApp?: StartApp,
  productName?: string,
  sealer?: Sealer,
  mailer?: Mailer,
  pusher?: Pusher,
  partnerPost?: PartnerPost,
): Promise<Install> {
  const db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const sent: string[] = [];
  const cfg: AuthConfig = {
    db,
    secret: "y".repeat(40),
    baseURL: BASE,
    sendInvitation: async (i) => {
      sent.push(i.url);
    },
  };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  const app = createApp({
    db,
    auth,
    baseURL: BASE,
    webRoot: join(dir, "web"),
    shiftsRoot: join(dir, "shifts"),
    ...(startApp ? { startApp } : {}),
    ...(productName ? { productName } : {}),
    ...(sealer ? { sealer } : {}),
    ...(mailer ? { mailer } : {}),
    ...(pusher ? { pusher } : {}),
    ...(partnerPost ? { partnerPost } : {}),
  });
  const userIds: Record<string, string> = {};
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  userIds.owner = o.response.user.id;
  const owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  const join_ = async (role: "manager" | "cook" | "viewer" | "chef" | "kitchen_help") => {
    await auth.api.createInvitation({
      headers: new Headers({ cookie: owner }),
      body: { email: `${role}@example.com`, role, organizationId: company!.id },
    });
    const invite = sent.at(-1)!.split("/").at(-1)!;
    const u = await auth.api.signUpEmail({
      headers: new Headers({ "x-invitation-id": invite }),
      body: { email: `${role}@example.com`, password: PASSWORD, name: role[0]!.toUpperCase() + role.slice(1) },
      returnHeaders: true,
    });
    userIds[role] = u.response.user.id;
    const cookie = cookies(u.headers);
    await auth.api.acceptInvitation({ headers: new Headers({ cookie }), body: { invitationId: invite } });
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie }), body: { organizationId: company!.id } });
    return cookie;
  };
  const manager = await join_("manager");
  const cook = await join_("cook");
  const viewer = await join_("viewer");
  const chef = await join_("chef");
  const help = await join_("kitchen_help");
  const call = async (path: string, cookie: string, method = "GET", body?: unknown) =>
    app.request(`${BASE}/api/kitchen${path}`, {
      method,
      headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return { db, auth, app, companyId: company!.id, owner, manager, cook, viewer, chef, help, userIds, call };
}

export const cleanUp = () => rmSync(dir, { recursive: true, force: true });
