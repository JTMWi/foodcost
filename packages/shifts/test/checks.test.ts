import { describe, expect, it } from "vitest";
import {
  ageOn,
  CHECKS,
  quarterDays,
  quarterOf,
  rulesOf,
  runChecks,
  studentHours,
  workedMinutes,
  workingDaysUntil,
  type CheckContract,
  type CheckPerson,
  type CheckShift,
  type CheckWorld,
} from "../src/index.ts";
import { addDays } from "../src/time.ts";

/* The checks, on rosters small enough to work out by hand. 4 January 2027 is a Monday. */
const rules = rulesOf("BE")!;
const terms = (kind: CheckContract["kind"], more: Partial<CheckContract> = {}): CheckContract => ({
  kind,
  startsOn: "2026-01-01",
  endsOn: null,
  weeklyMinutes: null,
  written: true,
  viaAgency: false,
  variableRoster: false,
  ...more,
});
const person = (id: string, more: Partial<CheckPerson> = {}): CheckPerson => ({
  id,
  name: id[0]!.toUpperCase() + id.slice(1),
  birthDate: "1990-05-05",
  contracts: [],
  documents: [],
  studentYears: [],
  ...more,
});
let n = 0;
const shift = (staffId: string, day: string, start: number, end: number, more: Partial<CheckShift> = {}): CheckShift => ({
  id: `s${String(++n).padStart(3, "0")}`,
  staffId,
  siteId: "main",
  day,
  startMin: start * 60,
  endMin: end * 60,
  breakMin: 0,
  toldAsIs: true,
  overridden: [],
  ...more,
});
const run = (people: CheckPerson[], shifts: CheckShift[], more: Partial<CheckWorld> = {}) =>
  runChecks({
    rules,
    country: "BE",
    shifts,
    people,
    from: "2027-01-01",
    to: "2027-12-31",
    today: "2026-12-01",
    registeredTill: false,
    ...more,
  });
const ids = (people: CheckPerson[], shifts: CheckShift[], more: Partial<CheckWorld> = {}) =>
  run(people, shifts, more).map((f) => `${f.day} ${f.check}${f.overridden ? " (let through)" : ""}`);

describe("small sums", () => {
  it("counts age, quarters, worked time and student hours", () => {
    expect(ageOn("2010-06-01", "2027-05-31")).toBe(16);
    expect(ageOn("2010-06-01", "2027-06-01")).toBe(17);
    expect(quarterOf("2027-03-31")).toBe("2027-Q1");
    expect(quarterOf("2027-10-01")).toBe("2027-Q4");
    expect(quarterDays("2027-Q1")).toEqual({ from: "2027-01-01", to: "2027-03-31" });
    expect(quarterDays("2027-Q4")).toEqual({ from: "2027-10-01", to: "2027-12-31" });
    expect(workedMinutes({ startMin: 600, endMin: 1080, breakMin: 30 })).toBe(450);
    // 7 h 30 worked: every started hour is a whole one.
    expect(studentHours({ startMin: 600, endMin: 1080, breakMin: 30 })).toBe(8);
    expect(studentHours({ startMin: 600, endMin: 780, breakMin: 0 })).toBe(3);
  });

  it("counts working days: every day but Sundays and public holidays", () => {
    // Monday to the next Monday: Monday to Saturday.
    expect(workingDaysUntil("BE", "2027-01-04", "2027-01-11")).toBe(6);
    // Thursday 31 December, New Year's Day (Friday), Saturday, Sunday.
    expect(workingDaysUntil("BE", "2026-12-31", "2027-01-04")).toBe(2);
    expect(workingDaysUntil("BE", "2027-01-04", "2027-01-04")).toBe(0);
    expect(workingDaysUntil("BE", "2027-01-05", "2027-01-04")).toBe(0);
  });
});

describe("students", () => {
  const stu = (more: Partial<CheckPerson> = {}) => person("sam", { contracts: [terms("student")], ...more });
  const papers = [
    { kind: "student_contract", from: "2027-01-01", to: "2027-06-30" },
    { kind: "enrolment", from: "2026-09-01", to: "2027-08-31" },
  ];

  it("blocks a student without a contract on record and warns for the enrolment", () => {
    expect(ids([stu()], [shift("sam", "2027-01-05", 10, 14)])).toEqual(["2027-01-05 student_contract", "2027-01-05 student_enrolment"]);
    expect(ids([stu({ documents: papers })], [shift("sam", "2027-01-05", 10, 14)])).toEqual([]);
    // The contract on record ends on 30 June.
    expect(ids([stu({ documents: papers })], [shift("sam", "2027-07-01", 10, 14)])).toEqual(["2027-07-01 student_contract"]);
  });

  it("counts hours from elsewhere, warns near 650 and blocks past it", () => {
    const sam = stu({ documents: papers, studentYears: [{ year: 2027, hoursElsewhere: 510, ordinary: false }] });
    const shifts = [
      shift("sam", "2027-01-05", 9, 17.5, { breakMin: 30 }), // 8 h: 518, under 80% (520)
      shift("sam", "2027-01-07", 10, 12.25), // 2 h 15: 3 h, 521: near
      shift("sam", "2027-01-09", 8, 16, { breakMin: 30 }), // 7 h 30: 8 h, 529
    ];
    expect(ids([sam], shifts)).toEqual(["2027-01-07 student_hours_near", "2027-01-09 student_hours_near"]);
    const full = stu({ documents: papers, studentYears: [{ year: 2027, hoursElsewhere: 640, ordinary: false }] });
    const two = [shift("sam", "2027-01-05", 9, 17.5, { breakMin: 30 }), shift("sam", "2027-01-07", 10, 13)]; // 648, then 651
    const found = run([full], two);
    expect(found.map((f) => `${f.day} ${f.check} ${f.level}`)).toEqual([
      "2027-01-05 student_hours_near warn",
      "2027-01-07 student_hours block",
    ]);
    expect(found[1]!.message).toContain("651 of 650");
    // Accepted at ordinary contributions: nothing blocks, and nothing warns past the limit.
    const accepted = stu({ documents: papers, studentYears: [{ year: 2027, hoursElsewhere: 640, ordinary: true }] });
    expect(ids([accepted], two)).toEqual(["2027-01-05 student_hours_near"]);
  });
});

describe("flexi-jobs", () => {
  it("blocks without the framework agreement and without the OK for the quarter", () => {
    const flo = person("flo", { contracts: [terms("flexi")] });
    expect(ids([flo], [shift("flo", "2027-01-05", 18, 22)])).toEqual(["2027-01-05 flexi_framework", "2027-01-05 flexi_ok"]);
    const ready = {
      ...flo,
      documents: [
        { kind: "flexi_framework", from: "2026-01-01", to: null },
        { kind: "flexi_ok", from: "2027-01-01", to: "2027-03-31" },
      ],
    };
    expect(ids([ready], [shift("flo", "2027-01-05", 18, 22), shift("flo", "2027-04-02", 18, 22)])).toEqual(["2027-04-02 flexi_ok"]);
    expect(run([ready], [shift("flo", "2027-04-02", 18, 22)])[0]!.message).toContain("2027-Q2");
  });
});

describe("under 18", () => {
  const papers = [
    { kind: "student_contract", from: "2027-01-01", to: "2027-12-31" },
    { kind: "enrolment", from: "2026-09-01", to: "2027-08-31" },
  ];
  it("blocks work after 20:00 under 16 and after 23:00 at 16 and 17", () => {
    const kid = person("kim", { birthDate: "2011-06-01", contracts: [terms("student")], documents: papers });
    const teen = person("tom", { birthDate: "2010-06-01", contracts: [terms("student")], documents: papers });
    const adult = person("ada", { birthDate: "2009-01-05", contracts: [terms("student")], documents: papers });
    const found = run(
      [kid, teen, adult],
      [
        shift("kim", "2027-01-05", 17, 20),
        shift("kim", "2027-01-06", 17, 20.5),
        shift("tom", "2027-01-05", 19, 23),
        shift("tom", "2027-01-06", 19, 23.5),
        shift("ada", "2027-01-05", 19, 25), // 18 that day
      ],
    );
    expect(found.map((f) => `${f.staffId} ${f.day} ${f.check} ${f.level}`)).toEqual([
      "kim 2027-01-06 minor_late block",
      "tom 2027-01-06 minor_late block",
    ]);
    expect(found[0]!.message).toContain("is 15");
    expect(found[0]!.message).toContain("after 20:00");
    expect(found[1]!.message).toContain("after 23:00");
  });

  it("asks 12 hours of rest, a break after 4.5 hours and one Sunday in two", () => {
    const teen = person("tom", { birthDate: "2010-06-01", contracts: [terms("student")], documents: papers });
    expect(
      ids(
        [teen],
        [
          shift("tom", "2027-01-05", 15, 20),
          shift("tom", "2027-01-06", 7.5, 11.5), // 11 h 30 after 20:00
          shift("tom", "2027-01-10", 10, 14), // a Sunday
          shift("tom", "2027-01-17", 10, 14), // the next Sunday
        ],
      ),
    ).toEqual(["2027-01-05 break_missing", "2027-01-06 rest_daily", "2027-01-17 minor_sundays"]);
  });
});

describe("extras", () => {
  const eve = person("eve", { contracts: [terms("extra")] });
  it("blocks a third day in a row and warns for a shift under 2 hours", () => {
    const found = ids(
      [eve],
      [
        shift("eve", "2027-01-05", 18, 22),
        shift("eve", "2027-01-06", 18, 22),
        shift("eve", "2027-01-07", 18, 19),
        shift("eve", "2027-01-09", 18, 22),
      ],
    );
    expect(found).toEqual(["2027-01-07 extra_third_day", "2027-01-07 extra_short"]);
  });

  it("warns from 80% of the 50 days of a person, counting a day once", () => {
    // Every other day from 4 January: day 40 is the first warned.
    const shifts = Array.from({ length: 41 }, (_, i) => shift("eve", addDays("2027-01-04", i * 2), 18, 22));
    shifts.push(shift("eve", "2027-01-04", 10, 14)); // a second shift on day one
    const found = run([eve], shifts).filter((f) => f.check === "extra_days_person");
    expect(found.map((f) => f.day)).toEqual([addDays("2027-01-04", 78), addDays("2027-01-04", 80)]);
    expect(found[0]!.message).toContain("day 40 of the 50");
  });

  it("warns from 80% of the 200 days of the business, over all extras", () => {
    const extras = Array.from({ length: 4 }, (_, i) => person(`x${i}`, { contracts: [terms("extra")] }));
    // 4 extras, 40 separate days each, every third day: 160 days, the last four are at 157 to 160.
    const shifts = extras.flatMap((p) => Array.from({ length: 40 }, (_, i) => shift(p.id, addDays("2027-01-04", i * 3), 18, 22)));
    const found = run(extras, shifts).filter((f) => f.check === "extra_days_business");
    expect(found.length).toBe(1);
    expect(found[0]!.day).toBe(addDays("2027-01-04", 117));
    expect(found[0]!.message).toContain("day 160 of the 200");
  });
});

describe("rest, breaks and contract hours", () => {
  it("warns for less than 11 hours between two days and for a long shift without a break", () => {
    const al = person("al", { contracts: [terms("fixed", { weeklyMinutes: 2280 })] });
    const found = run(
      [al],
      [shift("al", "2027-01-05", 16, 23), shift("al", "2027-01-06", 8, 14), shift("al", "2027-01-07", 10, 16.5, { breakMin: 30 })],
    );
    expect(found.map((f) => `${f.day} ${f.check}`)).toEqual(["2027-01-05 break_missing", "2027-01-06 rest_daily"]);
    expect(found[1]!.message).toContain("9 hours of rest");
  });

  it("does not count two parts of a split day as too little rest", () => {
    const al = person("al", { contracts: [terms("fixed", { weeklyMinutes: 2280 })] });
    expect(ids([al], [shift("al", "2027-01-05", 11, 14), shift("al", "2027-01-05", 18, 22)])).toEqual([]);
  });

  it("warns when a week leaves no 35 hours free", () => {
    const al = person("al", { contracts: [terms("fixed", { weeklyMinutes: 2280 })] });
    // Monday to Sunday 09:00 to 15:00, and the Mondays around it: the longest gap is 18 hours.
    const shifts = Array.from({ length: 9 }, (_, i) => shift("al", addDays("2027-01-03", i), 9, 15));
    const found = run([al], shifts).filter((f) => f.check === "rest_weekly");
    expect(found.map((f) => f.day)).toEqual(["2027-01-10"]);
    expect(found[0]!.message).toContain("the longest is 18 hours");
  });

  it("warns a part-timer's shift under 3 hours, not a full-timer's", () => {
    const part = person("pat", { contracts: [terms("fixed", { weeklyMinutes: 1200 })] });
    const full = person("fay", { contracts: [terms("fixed", { weeklyMinutes: 2280 })] });
    expect(ids([part, full], [shift("pat", "2027-01-05", 10, 12), shift("fay", "2027-01-05", 10, 12)])).toEqual(["2027-01-05 short_shift"]);
  });

  it("warns when a changing part-time roster is told inside 3 working days", () => {
    const pat = person("pat", { contracts: [terms("fixed", { weeklyMinutes: 1200, variableRoster: true })] });
    const fixed = person("fay", { contracts: [terms("fixed", { weeklyMinutes: 1200 })] });
    const draft = { toldAsIs: false };
    const found = ids(
      [pat, fixed],
      [
        shift("pat", "2027-01-06", 10, 14, draft), // Monday and Tuesday: 2 working days
        shift("pat", "2027-01-07", 10, 14, draft), // 3
        shift("pat", "2027-01-08", 10, 14), // told already
        shift("fay", "2027-01-06", 10, 14, draft), // fixed days and hours
      ],
      { today: "2027-01-04" },
    );
    expect(found).toEqual(["2027-01-06 late_notice"]);
  });

  it("warns from 80% of the yearly ceiling of hours above contract, higher with a registered till", () => {
    const pat = person("pat", { contracts: [terms("fixed", { weeklyMinutes: 600 })] });
    // 6 days of 10 hours with a break of 30 minutes: 57 h a week, 47 above contract. 288 h (80% of 360) is passed in week 7.
    const shifts = Array.from({ length: 8 }, (_, w) =>
      Array.from({ length: 6 }, (_, d) => shift("pat", addDays("2027-01-04", w * 7 + d), 9, 19, { breakMin: 30 })),
    ).flat();
    const found = run([pat], shifts).filter((f) => f.check === "overtime");
    expect(found.map((f) => f.day)).toEqual([addDays("2027-01-04", 6 * 7 + 5), addDays("2027-01-04", 7 * 7 + 5)]);
    expect(found[0]!.message).toContain("329 hours above contract");
    expect(found[0]!.message).toContain("360 hours");
    // 80% of 450 is 360: reached in week 8 (376).
    const till = run([pat], shifts, { registeredTill: true }).filter((f) => f.check === "overtime");
    expect(till.map((f) => f.day)).toEqual([addDays("2027-01-04", 7 * 7 + 5)]);
  });
});

describe("what is asked for", () => {
  const sam = person("sam", { contracts: [terms("student")] });
  it("keeps a block that was let through, marked", () => {
    const found = run([sam], [shift("sam", "2027-01-05", 10, 14, { overridden: ["student_contract", "student_enrolment"] })]);
    expect(found.map((f) => [f.check, f.level, f.overridden])).toEqual([
      ["student_contract", "block", true],
      // A warning is never "let through".
      ["student_enrolment", "warn", false],
    ]);
  });

  it("answers only for the days and the site asked, counting what lies outside", () => {
    const eve = person("eve", { contracts: [terms("extra")] });
    const shifts = [
      shift("eve", "2027-01-05", 18, 22, { siteId: "bar" }),
      shift("eve", "2027-01-06", 18, 22, { siteId: "bar" }),
      shift("eve", "2027-01-07", 18, 22),
      shift("eve", "2027-01-08", 18, 22, { siteId: "bar" }),
    ];
    expect(ids([eve], shifts, { siteId: "main" })).toEqual(["2027-01-07 extra_third_day"]);
    expect(ids([eve], shifts, { from: "2027-01-08", to: "2027-01-08" })).toEqual(["2027-01-08 extra_third_day"]);
    expect(ids([eve], shifts, { siteId: "bar", from: "2027-01-05", to: "2027-01-06" })).toEqual([]);
  });

  it("warns for a day without a contract only for someone who has one at all, and skips open shifts", () => {
    const old = person("old", { contracts: [terms("fixed", { endsOn: "2026-12-31" })] });
    const none = person("new");
    expect(
      ids(
        [old, none],
        [shift("old", "2027-01-05", 10, 14), shift("new", "2027-01-05", 10, 14), { ...shift("x", "2027-01-05", 10, 14), staffId: null }],
      ),
    ).toEqual(["2027-01-05 no_contract"]);
  });

  it("warns for a coming shift whose Dimona is not on record, not for fixed staff or agency staff", () => {
    const eve = person("eve", { contracts: [terms("extra")] });
    const ag = person("ag", { contracts: [terms("extra", { viaAgency: true })] });
    const al = person("al", { contracts: [terms("fixed")] });
    const found = ids(
      [eve, ag, al],
      [
        shift("eve", "2027-01-05", 18, 22, { declared: false }),
        shift("eve", "2027-01-08", 18, 22, { declared: true }),
        shift("eve", "2027-01-02", 18, 22, { declared: false }), // past
        shift("ag", "2027-01-05", 18, 22, { declared: false }),
        shift("al", "2027-01-05", 18, 22, { declared: false }),
      ],
      { today: "2027-01-04" },
    );
    expect(found).toEqual(["2027-01-05 dimona_unfiled"]);
  });

  it("says nothing for a check the business switched off, block or warning", () => {
    const one = [shift("sam", "2027-01-05", 10, 14)];
    expect(ids([sam], one)).toEqual(["2027-01-05 student_contract", "2027-01-05 student_enrolment"]);
    expect(ids([sam], one, { off: ["student_contract"] })).toEqual(["2027-01-05 student_enrolment"]);
    expect(ids([sam], one, { off: ["student_enrolment", "student_contract", "nothing"] })).toEqual([]);
  });

  it("has a level for every check and a sentence for every finding", () => {
    for (const level of Object.values(CHECKS)) expect(["block", "warn"]).toContain(level);
    const sam2 = person("sam", { contracts: [terms("student")] });
    for (const f of run([sam2], [shift("sam", "2027-01-05", 10, 14)])) expect(f.message).toMatch(/^[A-Z].*\.$/);
  });

  it("sends each sentence as a text with values too, hours as numbers, for a screen in another language", () => {
    const sam2 = person("sam", { contracts: [terms("student")] });
    const found = run([sam2], [shift("sam", "2027-01-05", 10, 17)]).find((f) => f.check === "break_missing")!;
    expect(found.message).toBe("This shift is longer than 6 hours and has no break.");
    expect(found.say).toEqual({ key: "This shift is longer than {{longestH}} hours and has no break.", values: { longestH: 6 } });
  });
});

describe("a generated roster", () => {
  it("gives the recorded findings", () => {
    // A small fixed generator: the same roster every run.
    let seed = 20261212;
    const rnd = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % max;
    };
    const people = [
      person("ann", { contracts: [terms("fixed", { weeklyMinutes: 2280 })] }),
      person("bob", { contracts: [terms("fixed", { weeklyMinutes: 1200, variableRoster: true })] }),
      person("cy", {
        contracts: [terms("student")],
        birthDate: "2010-03-01",
        studentYears: [{ year: 2027, hoursElsewhere: 500, ordinary: false }],
      }),
      person("dee", { contracts: [terms("flexi")], documents: [{ kind: "flexi_framework", from: "2026-01-01", to: null }] }),
      person("eve", { contracts: [terms("extra")] }),
      person("fred", { contracts: [terms("fixed", { weeklyMinutes: 2280, endsOn: "2027-02-14" })] }),
    ];
    let k = 0;
    const shifts: CheckShift[] = [];
    for (let d = 0; d < 84; d++) {
      const day = addDays("2027-01-04", d);
      for (const p of people) {
        if (rnd(10) < 4) continue;
        const start = 7 * 60 + rnd(12) * 60;
        const length = 120 + rnd(9) * 60;
        shifts.push({
          id: `g${String(++k).padStart(3, "0")}`,
          staffId: p.id,
          siteId: rnd(4) === 0 ? "bar" : "main",
          day,
          startMin: start,
          endMin: start + length,
          breakMin: length > 360 && rnd(3) > 0 ? 30 : 0,
          toldAsIs: rnd(3) > 0,
          overridden: [],
        });
      }
    }
    const found = runChecks({
      rules,
      country: "BE",
      shifts,
      people,
      from: "2027-01-04",
      to: "2027-03-28",
      today: "2027-02-01",
      registeredTill: false,
    });
    const count: Record<string, number> = {};
    for (const f of found) count[f.check] = (count[f.check] ?? 0) + 1;
    expect({ shifts: shifts.length, findings: found.length, count }).toMatchSnapshot();
    expect(
      found
        .filter((f) => f.day >= "2027-02-08" && f.day <= "2027-02-14")
        .map((f) => `${f.day} ${f.shiftId} ${f.staffId} ${f.level} ${f.check}: ${f.message}`),
    ).toMatchSnapshot();
  });
});
