import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/* Guest loyalty, the staff side (ADR 0040, phase 2): join at the till, credit a sale, spend on a reward, correct by hand, replace, export, erase. */
let i: Install;
let code = "";
let key = "";
beforeAll(async () => {
  i = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 7).toString("base64")));
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

const send = async (path: string, who: string, method = "GET", body?: unknown) => {
  const r = await i.call(path, who, method, body);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test answers are read loosely
  return { status: r.status, json: (await r.json()) as Record<string, any> };
};

describe("the program and its rewards", () => {
  it("is saved by an owner, refused to a cook, and a bad value is a plain 400", async () => {
    expect((await send("/loyalty/program", i.owner, "PUT", { pointsPerUnit: 2, stampsOn: true, stampGoal: 5 })).status).toBe(200);
    const read = await send("/loyalty/program", i.owner);
    expect(read.json.program.pointsPerUnit).toBe(2);
    expect(read.json.program.stampGoal).toBe(5);
    expect((await send("/loyalty/program", i.cook, "PUT", { pointsPerUnit: 3 })).status).toBe(403);
    const bad = await send("/loyalty/program", i.owner, "PUT", { expireMonths: 0 });
    expect(bad.status).toBe(400);
    await send("/loyalty/program", i.owner, "PUT", { pointsPerUnit: 1, stampsOn: false });
  });

  it("makes a reward and changes it in place", async () => {
    const made = await send("/loyalty/rewards", i.owner, "POST", {
      name: "Free coffee",
      kind: "percent",
      percent: 100,
      cost: 10,
      unit: "points",
    });
    expect(made.status).toBe(201);
    const changed = await send(`/loyalty/rewards/${made.json.id}`, i.owner, "PUT", { cost: 12 });
    expect(changed.json.cost).toBe(12);
    expect((await send("/loyalty/program", i.owner)).json.rewards).toHaveLength(1);
  });
});

describe("a card at the till", () => {
  it("joins a guest only with the points agreed, and gives the code and key once", async () => {
    const no = await send("/loyalty/guests", i.manager, "POST", { firstName: "Mia" });
    expect(no.status).toBe(400);
    const yes = await send("/loyalty/guests", i.manager, "POST", { firstName: "Mia", points: true });
    expect(yes.status).toBe(201);
    code = yes.json.code;
    key = yes.json.key;
    expect(code).toMatch(/^FC1-/);
    expect(key.length).toBeGreaterThan(20);
  });

  it("shows staff the first name and the balance, and nothing else", async () => {
    const r = await send(`/loyalty/card?code=${encodeURIComponent(code.toLowerCase())}`, i.manager);
    expect(r.status).toBe(200);
    expect(Object.keys(r.json).sort()).toEqual(["balance", "birthday", "firstName", "rewards", "stampGoal"]);
    expect(r.json.firstName).toBe("Mia");
    expect(r.json.balance).toEqual({ points: 0, stamps: 0 });
    expect((await send("/loyalty/card?code=FC1-NOPE-NOPE-NOPE", i.manager)).status).toBe(400);
    expect((await send(`/loyalty/card?code=${code}`, i.cook)).status).toBe(403);
  });

  it("credits a sale once, however often the phone tries again", async () => {
    const sale = { code, saleId: "attempt-1", totalCents: 2350 };
    const first = await send("/loyalty/credit", i.manager, "POST", sale);
    expect(first.status).toBe(200);
    expect(first.json.points).toBe(23);
    expect(first.json.again).toBe(false);
    const again = await send("/loyalty/credit", i.manager, "POST", sale);
    expect(again.json.again).toBe(true);
    expect(again.json.balance.points).toBe(23);
    expect((await send("/loyalty/credit", i.manager, "POST", { code, saleId: "x", totalCents: -5 })).status).toBe(400);
  });

  it("spends points on a reward, and refuses when there are too few", async () => {
    const rewards = (await send("/loyalty/program", i.owner)).json.rewards as { id: string }[];
    const spent = await send("/loyalty/redeem", i.manager, "POST", { code, rewardId: rewards[0]!.id });
    expect(spent.status).toBe(200);
    expect(spent.json.balance.points).toBe(11);
    const again = await send("/loyalty/redeem", i.manager, "POST", { code, rewardId: rewards[0]!.id });
    expect(again.status).toBe(400);
  });

  it("corrects by hand only with the right and a note", async () => {
    expect((await send("/loyalty/adjust", i.manager, "POST", { code, points: 5, note: "Missed sale" })).status).toBe(200);
    expect((await send("/loyalty/adjust", i.owner, "POST", { code, points: 5, note: "" })).status).toBe(400);
    const ok = await send("/loyalty/adjust", i.owner, "POST", { code, points: -2, note: "Typed twice" });
    expect(ok.json.balance.points).toBe(14);
    expect((await send("/loyalty/adjust", i.cook, "POST", { code, points: 5, note: "Because" })).status).toBe(403);
  });

  it("replaces a lost card: the old code stops working", async () => {
    const fresh = await send("/loyalty/card/replace", i.manager, "POST", { code });
    expect(fresh.status).toBe(200);
    expect((await send(`/loyalty/card?code=${code}`, i.manager)).status).toBe(400);
    code = fresh.json.code;
    expect((await send(`/loyalty/card?code=${code}`, i.manager)).json.balance.points).toBe(14);
  });

  it("exports what is kept, and erases only after the password again", async () => {
    const out = await send(`/loyalty/guest?code=${code}`, i.owner);
    expect(out.status).toBe(200);
    expect(out.json.guest.firstName).toBe("Mia");
    expect(out.json.ledger.length).toBeGreaterThan(2);
    const first = await send("/loyalty/guest/erase", i.owner, "POST", { code });
    expect(first.status).not.toBe(200);
    expect((await send("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
    expect((await send("/loyalty/guest/erase", i.owner, "POST", { code })).status).toBe(200);
    expect((await send(`/loyalty/card?code=${code}`, i.manager)).status).toBe(400);
  });
});

describe("the birthday reward", () => {
  it("is offered around the birthday, given once a year, and never shows the birth date", async () => {
    expect((await send("/loyalty/program", i.owner, "PUT", { birthdayPoints: 30 })).status).toBe(400); // the birth date is not asked yet
    expect((await send("/loyalty/program", i.owner, "PUT", { birthDateMode: "optional", birthdayPoints: 30 })).status).toBe(200);
    const now = new Date();
    const born = `${now.getUTCFullYear() - 30}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(Math.min(now.getUTCDate(), 28)).padStart(2, "0")}`;
    const joined = await send("/loyalty/guests", i.manager, "POST", { firstName: "Bo", birthDate: born, points: true });
    expect(joined.status).toBe(201);
    const card = await send(`/loyalty/card?code=${joined.json.code}`, i.manager);
    expect(card.json.birthday).toEqual({ points: 30 });
    expect(JSON.stringify(card.json)).not.toContain(born);
    expect((await send("/loyalty/birthday", i.cook, "POST", { code: joined.json.code })).status).toBe(403);
    const given = await send("/loyalty/birthday", i.manager, "POST", { code: joined.json.code });
    expect(given.status).toBe(200);
    expect(given.json.balance.points).toBe(30);
    expect((await send("/loyalty/birthday", i.manager, "POST", { code: joined.json.code })).status).toBe(400);
    expect((await send(`/loyalty/card?code=${joined.json.code}`, i.manager)).json.birthday).toBeNull();
    await send("/loyalty/program", i.owner, "PUT", { birthdayPoints: 0, birthDateMode: "off" });
  });
});

describe("the odd-activity list", () => {
  it("is for owners and admins only and reads the ledger alone", async () => {
    expect((await send("/loyalty/odd-activity", i.manager)).status).toBe(403);
    expect((await send("/loyalty/odd-activity", i.cook)).status).toBe(403);
    const first = await send("/loyalty/odd-activity", i.owner);
    expect(first.status).toBe(200);
    expect(Array.isArray(first.json)).toBe(true);
    // Five hand corrections of one card by the same owner inside a week is odd enough to list.
    const joined = await send("/loyalty/guests", i.manager, "POST", { firstName: "Cy", points: true });
    for (let n = 0; n < 3; n++) {
      expect((await send("/loyalty/adjust", i.owner, "POST", { code: joined.json.code, points: 1, note: `Fix ${n}` })).status).toBe(200);
    }
    const list = (await send("/loyalty/odd-activity", i.owner)).json as unknown as {
      rule: string;
      by: string | null;
      card: string | null;
    }[];
    const flag = list.find((f) => f.rule === "many_corrections");
    expect(flag).toBeTruthy();
    expect(flag!.card).toBeNull();
    expect(JSON.stringify(list)).not.toContain("Cy");
  });
});

describe("while the part is off", () => {
  it("every staff route answers appOff", async () => {
    await i.call("/apps", i.owner, "PUT", { loyalty: false });
    for (const [method, path] of [
      ["GET", "/loyalty/card?code=x"],
      ["POST", "/loyalty/credit"],
      ["PUT", "/loyalty/program"],
    ] as const) {
      const r = await send(path, i.owner, method, method === "GET" ? undefined : {});
      expect(r.status, path).toBe(403);
      expect(r.json.appOff).toBe("loyalty");
    }
    await i.call("/apps", i.owner, "PUT", { loyalty: true });
  });
});
