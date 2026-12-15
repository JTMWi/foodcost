import type { Mailer } from "@foodcost/mail";
import type { Pusher } from "@foodcost/push";
import type { Context } from "hono";
import type { Access, can, SecurityEvent } from "@foodcost/auth";
import type { ChangeContext, CompanyScope, Db } from "@foodcost/db";
import { toCsv } from "@foodcost/kitchen";
import type { PasswordConfirmations, SessionVars } from "./session.ts";

/** `role` is what the membership holds (one or more roles, commas between); `access` is what those roles allow now (ADR 0027). */
export type Member = { userId: string; companyId: string; role: string; access: Access };
export type Env = { Variables: { member: Member; apiToken?: { id: string; name: string } } & SessionVars };
export type Resource = Parameters<typeof can>[1];

/**
 * What every group of kitchen routes needs: the role check, the refusal, the
 * company transaction and the body reader. Built once in `kitchen-routes.ts`
 * and handed to each `*-routes.ts` file.
 */
export interface Kit {
  db: Db;
  confirmations: PasswordConfirmations;
  allowed(c: Context<Env>, resource: Resource, action: string): boolean;
  /** Logs the refusal and answers 403. */
  refuse(c: Context<Env>): Response;
  /** Null when the person typed their password in the last 10 minutes; otherwise the answer that asks for it. */
  passwordAgain(c: Context<Env>): Response | null;
  changeContext(c: Context<Env>): ChangeContext;
  /** Runs `fn` inside the signed-in person's company. */
  run<T>(c: Context<Env>, fn: (s: CompanyScope) => Promise<T>): Promise<T>;
  body<T>(c: Context<Env>): Promise<T>;
  /** Logs a security event for the signed-in person and their company. */
  log(c: Context<Env>, kind: string, detail?: SecurityEvent["detail"]): Promise<void>;
  /** Read before opening the company transaction: SQLite has one connection. */
  company(c: Context<Env>): Promise<{ pricesIncludeTax: boolean; country: string }>;
  /** What mails and screens call the install. */
  productName: string;
  /** Sends mail; null when no mail host is set (SMTP_HOST). */
  mailer: Mailer | null;
  /** Sends web push; null when the install has no https address (ADR 0033). */
  pusher: Pusher | null;
  /** The address people open (BASE_URL); empty in tests that set none. */
  baseURL: string;
}

/** JSON, or a CSV download with ?format=csv (&sep=semicolon for a decimal comma). */
export function csvOr(c: Context<Env>, data: object, table: Parameters<typeof toCsv>[0], name: string) {
  if (c.req.query("format") !== "csv") return c.json(data);
  c.header("Content-Type", "text/csv; charset=utf-8");
  c.header("Content-Disposition", `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`);
  return c.body(toCsv(table, c.req.query("sep") === "semicolon"));
}
