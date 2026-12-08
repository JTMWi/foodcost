/**
 * Table types for Kysely. Every table that holds a company's data has a
 * `company_id` column; tests check that, and on PostgreSQL that row-level
 * security is switched on for it.
 *
 * Conventions: ids are text, timestamps are epoch milliseconds (bigint),
 * money is integer cents in the company's currency, flags are 0/1 integers
 * (SQLite has no boolean type).
 */
import type { Generated } from "kysely";

export interface CompaniesTable {
  id: string;
  name: string;
  slug: string;
  /** ISO 3166-1 alpha-2, e.g. BE. Drives tax and fiscal rules later. */
  country: string;
  /** ISO 4217, e.g. EUR. */
  currency: string;
  /** 1 = menu prices include VAT (EU), 0 = tax added at the till (US, Canada). */
  prices_include_tax: number;
  // Better Auth adds createdAt, logo and metadata (see packages/auth).
}

export interface CompanySettingsTable {
  company_id: string;
  key: string;
  value: string;
  updated_at: number;
}

/** An establishment: tax thresholds, devices and stock locations belong to a site. */
export interface SitesTable {
  id: string;
  company_id: string;
  name: string;
  /** IANA time zone, e.g. Europe/Brussels. */
  time_zone: string;
  archived_at: number | null;
  created_at: number;
}

/** A place in the kitchen or bar that prepares items: grill, cold, bar, coffee. */
export interface StationsTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  sort_order: number;
  archived_at: number | null;
}

/**
 * Append-only log of things that happened (orders, stock movements, ...).
 * Rows are never updated or deleted; triggers refuse it in both databases.
 * `id` is made by the sender, so a device that retries does not record twice.
 */
export interface EventsTable {
  seq: Generated<number>;
  id: string;
  company_id: string;
  site_id: string | null;
  device_id: string | null;
  /** The sending device's own counter, to spot gaps after it was offline. */
  device_seq: number | null;
  user_id: string | null;
  /** Dotted name, e.g. order.opened, line.bumped, stock.counted. */
  type: string;
  /** JSON text. */
  payload: string;
  at: number;
  recorded_at: number;
}

/**
 * A person who works for the company, whether or not they can sign in.
 * Kept apart from login accounts so scheduling and payroll can cover
 * staff who never use the app. user_id links to the login, if any.
 */
export interface StaffTable {
  id: string;
  company_id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  phone: string | null;
  archived_at: number | null;
  created_at: number;
}

/** A screen or terminal at a site: kitchen display, till tablet, card terminal. */
export interface DevicesTable {
  id: string;
  company_id: string;
  site_id: string;
  kind: "kds" | "pos" | "terminal" | "other";
  name: string;
  created_at: number;
  last_seen_at: number | null;
  revoked_at: number | null;
}

/**
 * Shared on purpose: a device's request carries only its token, so the
 * company is found from the token before any company is known. Only the
 * SHA-256 of the token is stored.
 */
export interface DeviceTokensTable {
  token_hash: string;
  prefix: string;
  company_id: string;
  device_id: string;
  created_at: number;
  revoked_at: number | null;
}

export interface Database {
  companies: CompaniesTable;
  company_settings: CompanySettingsTable;
  sites: SitesTable;
  stations: StationsTable;
  events: EventsTable;
  staff: StaffTable;
  devices: DevicesTable;
  device_tokens: DeviceTokensTable;
}

/**
 * Tables shared by all companies; everything else must carry company_id.
 * Sign-in tables are Better Auth's (packages/auth): they are needed before a
 * company is chosen. device_tokens carries company_id but is looked up by
 * token, so it has no row-level policy.
 */
export const SHARED_TABLES = [
  "companies",
  "device_tokens",
  "users",
  "sessions",
  "accounts",
  "verifications",
  "memberships",
  "invitations",
  "two_factors",
  "rate_limits",
] as const;

/** Names of tables that belong to one company. */
export type CompanyTable = Exclude<
  { [K in keyof Database]: Database[K] extends { company_id: string } ? K : never }[keyof Database],
  (typeof SHARED_TABLES)[number]
>;
