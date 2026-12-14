import type { Hono } from "hono";
import type { Sealer } from "@foodcost/db";
import {
  CHECKS,
  checksOff,
  dimonaHidden,
  setChecksOff,
  type CheckId,
  clearOverride,
  counters,
  csvOf,
  dimonaLines,
  dimonaTable,
  findingsFor,
  hasNationalNumber,
  lateChanges,
  markFiled,
  nationalNumbers,
  overridesBetween,
  overrideShift,
  rangeOf,
  reminders,
  ruleValues,
  unmarkFiled,
} from "@foodcost/roster";
import { todayOf } from "@foodcost/staff";
import { type Env, type Kit } from "./route-kit.ts";

/**
 * The checks on the roster and the Dimona list (ADR 0020). Findings need `roster read`; counters, reminders,
 * what was told late and the Dimona list are the planners' (`roster write`); letting a blocked shift through
 * needs `roster override` (owners and admins). National numbers go into the Dimona file only for a role with
 * `hr`, and each such download is written to the security log.
 */
export function checkRoutes(app: Hono<Env>, k: Kit, sealer: Sealer | null) {
  const { db, allowed, refuse, run, body, company, log } = k;

  /** Checks whose sentences show papers, student hours, contract kind or age: shortened for someone without `hr read`. */
  const PRIVATE_CHECKS = new Set<string>([
    "no_contract",
    "student_contract",
    "student_enrolment",
    "student_hours",
    "student_hours_near",
    "flexi_framework",
    "flexi_ok",
    "minor_late",
    "minor_sundays",
    "extra_third_day",
    "extra_days_person",
  ]);
  const SHORT = "A rule about this person's papers, contract or age stops or warns about this shift. Ask an owner or admin to look at it.";

  app.get("/roster/checks", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const siteId = c.req.query("siteId") || null;
    const { country } = await company(c);
    const seesPapers = allowed(c, "hr", "read");
    const out = await run(c, async (s) => ({
      ...(await findingsFor(s, { country, from, to, siteId, today: await todayOf(s) })),
      overrides: await overridesBetween(s, from, to),
    }));
    return c.json(
      seesPapers ? out : { ...out, findings: out.findings.map((f) => (PRIVATE_CHECKS.has(f.check) ? { ...f, message: SHORT } : f)) },
    );
  });
  app.get("/roster/rules", async (c) => {
    if (!allowed(c, "roster", "read")) return refuse(c);
    const { country } = await company(c);
    const { off, noDimona } = await run(c, async (s) => ({ off: await checksOff(s), noDimona: await dimonaHidden(s) }));
    return c.json({
      country,
      rules: ruleValues(country),
      // Every check with its level, and whether this business has it on. The Dimona check goes with a hidden Dimona list.
      checks: Object.entries(CHECKS)
        .filter(([id]) => !(noDimona && id === "dimona_unfiled"))
        .map(([id, level]) => ({ id, level, on: !off.includes(id as CheckId) })),
    });
  });
  /** Which checks are off for this business: the whole list. A check that is off neither blocks nor warns. */
  app.put("/roster/checks", async (c) => {
    if (!allowed(c, "roster", "override")) return refuse(c);
    const input = await body<{ off?: unknown }>(c);
    const off = await run(c, (s) => setChecksOff(s, input.off));
    await log(c, "roster.checks_off", { off: off.join(" ") });
    return c.json({ off });
  });
  app.get("/roster/counters", async (c) => {
    if (!allowed(c, "roster", "compliance")) return refuse(c);
    const { country } = await company(c);
    return c.json(
      await run(c, async (s) => {
        const said = Number(c.req.query("year"));
        const year = Number.isInteger(said) && said >= 2020 && said <= 2100 ? said : Number((await todayOf(s)).slice(0, 4));
        return { year, counters: await counters(s, { country, year }) };
      }),
    );
  });
  app.get("/roster/reminders", async (c) => {
    if (!allowed(c, "roster", "compliance")) return refuse(c);
    const { country } = await company(c);
    return c.json({ reminders: await run(c, async (s) => reminders(s, { country, today: await todayOf(s) })) });
  });
  app.get("/roster/late", async (c) => {
    if (!allowed(c, "roster", "compliance")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const { country } = await company(c);
    return c.json({ late: await run(c, (s) => lateChanges(s, { country, from, to, siteId: c.req.query("siteId") || null })) });
  });

  app.post("/shifts/:id/override", async (c) => {
    if (!allowed(c, "roster", "override")) return refuse(c);
    const input = await body<{ reason?: unknown }>(c);
    const { country } = await company(c);
    const userId = c.get("member").userId;
    const shiftId = c.req.param("id");
    const override = await run(c, async (s) =>
      overrideShift(s, { shiftId, reason: input.reason, country, today: await todayOf(s), userId }),
    );
    await log(c, "roster.override", { shiftId, checks: override.checks.join(" ") });
    return c.json({ override }, 201);
  });
  app.delete("/shifts/:id/override", async (c) => {
    if (!allowed(c, "roster", "override")) return refuse(c);
    await run(c, (s) => clearOverride(s, c.req.param("id")));
    return c.json({ ok: true });
  });

  app.get("/dimona", async (c) => {
    if (!allowed(c, "roster", "compliance")) return refuse(c);
    const { from, to } = rangeOf(c.req.query("from"), c.req.query("to"));
    const hr = allowed(c, "hr", "read");
    const csv = c.req.query("format") === "csv";
    const { country } = await company(c);
    const co = await db.kysely
      .selectFrom("companies")
      .select(["employer_number"])
      .where("id", "=", c.get("member").companyId)
      .executeTakeFirstOrThrow();
    const answer = await run(c, async (s) => {
      // One person's lines, for their profile.
      const only = c.req.query("staffId") || null;
      const lines = (await dimonaLines(s, { from, to })).filter((l) => !only || l.staffId === only);
      const have = await hasNationalNumber(s);
      return {
        lines,
        // Who still has no national number on file: the declaration can't be made without one.
        missingNumbers: [...new Set(lines.map((l) => l.staffId))].filter((id) => !have.has(id)),
        numbers:
          csv && hr && sealer ? await nationalNumbers(s, sealer, [...new Set(lines.map((l) => l.staffId))]) : new Map<string, string>(),
      };
    });
    if (!csv)
      return c.json({ from, to, country, lines: answer.lines, missingNumbers: answer.missingNumbers, employerNumber: co.employer_number });
    if (answer.numbers.size > 0) await log(c, "dimona.exported", { from, to, people: answer.numbers.size });
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="dimona-${from}-${to}.csv"`);
    return c.body(
      csvOf(dimonaTable(answer.lines, { numbers: answer.numbers, employerNumber: co.employer_number }), c.req.query("sep") === "semicolon"),
    );
  });
  app.post("/dimona/filed", async (c) => {
    if (!allowed(c, "roster", "compliance")) return refuse(c);
    const input = await body<{ key?: unknown; number?: unknown; from?: unknown; to?: unknown }>(c);
    const { from, to } = rangeOf(input.from, input.to);
    const userId = c.get("member").userId;
    return c.json({ line: await run(c, (s) => markFiled(s, { key: input.key, number: input.number, from, to, userId })) }, 201);
  });
  app.post("/dimona/unfiled", async (c) => {
    if (!allowed(c, "roster", "compliance")) return refuse(c);
    const input = await body<{ key?: unknown }>(c);
    await run(c, (s) => unmarkFiled(s, typeof input.key === "string" ? input.key : ""));
    return c.json({ ok: true });
  });
}
