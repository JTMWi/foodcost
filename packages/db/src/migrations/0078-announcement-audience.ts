import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";

/**
 * An announcement to a team (ADR 0036, phase 3): `announcements.team_of` is the staff id of the person whose team it is for
 * (everyone who reports to them, through every level, and they themselves). Null, as for every announcement written
 * before, is for everyone.
 */
export const announcementAudience = (): Migration => ({
  async up(db: Kysely<any>) {
    await db.schema.alterTable("announcements").addColumn("team_of", "text").execute();
  },
  async down(db: Kysely<any>) {
    await db.schema.alterTable("announcements").dropColumn("team_of").execute();
  },
});
