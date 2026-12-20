import type { Hono } from "hono";
import { memberNames } from "@foodcost/auth";
import { listAnnouncements, postAnnouncement, removeAnnouncement, teamLogins } from "@foodcost/roster";
import { planGuard } from "./plan-guard.ts";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * Announcements: a planner tells all staff something, one way. Everyone signed in reads them (`/my/announcements`);
 * writing one or taking one away is for someone who writes the roster and plans for everyone, because it reaches
 * everyone. There is no route to answer one, and none that says who read it.
 */
export function announcementRoutes(app: Hono<Env>, k: Kit) {
  const { db, allowed, refuse, run, body } = k;
  const guard = planGuard(k);

  app.get("/my/announcements", async (c) => {
    const { userId } = c.get("member");
    return c.json({ announcements: await run(c, (s) => listAnnouncements(s, Date.now(), { userId })) });
  });

  /** The same list for the planners' screen, with whether this person may write one. */
  app.get("/announcements", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const { userId } = c.get("member");
    // `canWrite` is for everyone; anyone who writes the roster may also tell their own team, when they have one.
    const team = await run(c, (s) => teamLogins(s, userId));
    return c.json({
      announcements: await run(c, (s) => listAnnouncements(s)),
      canWrite: guard.everyoneOnly(c) === null,
      canTeam: (team?.userIds.length ?? 0) > 0,
    });
  });

  app.post("/announcements", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const input = await body<{ text?: unknown; until?: unknown; audience?: unknown }>(c);
    // Everyone needs a planner for everyone; a team only needs the roster and a team.
    if (input.audience !== "team") {
      const no = guard.everyoneOnly(c);
      if (no) return no;
    }
    const m = c.get("member");
    // Memberships are read before the company transaction, like every other look at them.
    const name = (await memberNames(db, m.companyId, [m.userId])).get(m.userId) ?? "";
    const out = await run(c, (s) => postAnnouncement(s, input, { userId: m.userId, name }));
    return c.json(out, 201);
  });

  app.delete("/announcements/:id", async (c) => {
    if (!allowed(c, "roster", "write")) return refuse(c);
    const id = c.req.param("id");
    // Whoever plans for everyone takes any away; anyone else only the ones they wrote for their own team.
    const own = guard.everyoneOnly(c) === null ? undefined : { userId: c.get("member").userId };
    if (own && !(await run(c, (s) => removeAnnouncement(s, id, Date.now(), own)))) {
      // Not theirs to take away: refuse, unless there is no such announcement at all.
      const there = await run(c, async (s) => (await listAnnouncements(s)).some((x) => x.id === id));
      return there ? guard.everyoneOnly(c)! : c.json({ error: "That announcement is not there (any more)." }, 404);
    }
    if (!own && !(await run(c, (s) => removeAnnouncement(s, id))))
      return c.json({ error: "That announcement is not there (any more)." }, 404);
    return c.json({ ok: true });
  });
}
