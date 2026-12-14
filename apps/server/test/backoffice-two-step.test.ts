import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listSecurityEvents } from "@foodcost/auth";
import { behindTheDoor } from "../src/backoffice-routes.ts";
import { cleanUp, install, PASSWORD, type Install } from "./shift-install.ts";

/*
 * "Two-step sign-in to enter the back office" (ADR 0029): off until an owner or admin switches it on; while on,
 * someone without two-step sign-in is refused at the door and on the back office's own routes, and nowhere else.
 */
let i: Install;
const twoStep = (who: string, on: boolean) =>
  i.db.kysely
    .updateTable("users" as never)
    .set({ twoFactorEnabled: on ? 1 : 0 } as never)
    .where("id" as never, "=", i.userIds[who] as never)
    .execute();
beforeAll(async () => {
  i = await install();
  expect((await i.call("/confirm-password", i.owner, "POST", { password: PASSWORD })).status).toBe(200);
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("which routes are behind the door", () => {
  it("names the back office's own routes and leaves what the other apps read", () => {
    for (const [method, path] of [
      ["GET", "/backoffice"],
      ["GET", "/team/members"],
      ["GET", "/roles"],
      ["GET", "/screens"],
      ["GET", "/security-log"],
      ["GET", "/server-settings"],
      ["GET", "/backups"],
      ["POST", "/backups/x/restore"],
      ["PUT", "/options"],
      ["PUT", "/apps"],
      ["GET", "/clock/rules"],
      ["GET", "/api/kitchen/menus"],
    ] as const)
      expect(behindTheDoor(method, path), `${method} ${path}`).toBe(true);
    for (const [method, path] of [
      ["GET", "/options"],
      ["GET", "/apps"],
      ["GET", "/backups/health"],
      ["GET", "/recipes"],
      ["POST", "/confirm-password"],
      ["GET", "/sites"],
      ["POST", "/clock/in"],
      ["GET", "/menu"],
      ["GET", "/rolesx"],
    ] as const)
      expect(behindTheDoor(method, path), `${method} ${path}`).toBe(false);
  });
});

describe("two-step sign-in for the back office", () => {
  it("is off at first, and everyone who may enter does", async () => {
    const { call, owner, manager, cook } = i;
    expect(await (await call("/backoffice/two-step", owner)).json()).toEqual({
      twoStep: false,
      mine: false,
      without: ["Manager", "Owner"],
    });
    expect((await call("/backoffice", owner)).status).toBe(200);
    expect((await call("/backoffice", manager)).status).toBe(200);
    expect((await call("/backoffice", cook)).status).toBe(403);
  });

  it("is for owners and admins to read and change", async () => {
    const { call, manager, cook } = i;
    for (const who of [manager, cook]) {
      expect((await call("/backoffice/two-step", who)).status).toBe(403);
      expect((await call("/backoffice/two-step", who, "PUT", { twoStep: true })).status).toBe(403);
    }
  });

  it("can't be switched on by someone who has none, so nobody locks themselves out", async () => {
    const { call, owner } = i;
    const res = await call("/backoffice/two-step", owner, "PUT", { twoStep: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("for yourself first");
    expect((await call("/backoffice/two-step", owner, "PUT", { twoStep: "yes" })).status).toBe(400);
    expect((await call("/backoffice", owner)).status).toBe(200);
  });

  it("once on, refuses the door and the back office's routes to someone without it, and nothing else", async () => {
    const { call, owner, manager, cook, db, companyId } = i;
    await twoStep("owner", true);
    expect(await (await call("/backoffice/two-step", owner, "PUT", { twoStep: true })).json()).toEqual({ twoStep: true });
    expect(await (await call("/backoffice/two-step", owner)).json()).toEqual({ twoStep: true, mine: true, without: ["Manager"] });

    // The owner has it: everything as before.
    expect((await call("/backoffice", owner)).status).toBe(200);
    expect((await call("/screens", owner)).status).toBe(200);

    // The manager has none.
    const door = await call("/backoffice", manager);
    expect(door.status).toBe(403);
    expect(await door.json()).toMatchObject({ twoStepNeeded: true });
    const screens = await call("/screens", manager);
    expect(screens.status).toBe(403);
    expect((await screens.json()).twoStepNeeded).toBe(true);
    // What the other apps use stays open to them.
    expect((await call("/apps", manager)).status).toBe(200);
    expect((await call("/options", manager)).status).toBe(200);
    expect((await call("/recipes", manager)).status).toBe(200);
    // A cook gets the plain refusal, with no word about two-step sign-in.
    expect((await (await call("/backoffice", cook)).json()).twoStepNeeded).toBeUndefined();

    // Turning it on for themselves lets them in.
    await twoStep("manager", true);
    expect((await call("/backoffice", manager)).status).toBe(200);
    expect((await call("/screens", manager)).status).toBe(200);
    await twoStep("manager", false);

    const kinds = (await listSecurityEvents(db, companyId, { limit: 50 })).map((e) => e.kind);
    expect(kinds).toContain("backoffice.two_step");
    expect(kinds).toContain("backoffice.refused");
  });

  it("can't be switched off by an owner who dropped their own two-step sign-in", async () => {
    const { call, owner } = i;
    await twoStep("owner", false);
    const res = await call("/backoffice/two-step", owner, "PUT", { twoStep: false });
    expect(res.status).toBe(403);
    expect((await res.json()).twoStepNeeded).toBe(true);
    await twoStep("owner", true);
    expect(await (await call("/backoffice/two-step", owner, "PUT", { twoStep: false })).json()).toEqual({ twoStep: false });
    expect((await call("/backoffice", i.manager)).status).toBe(200);
  });

  it("asks for the password again before changing", async () => {
    const fresh = await install();
    expect(await (await fresh.call("/backoffice/two-step", fresh.owner, "PUT", { twoStep: false })).json()).toMatchObject({ reauth: true });
    await fresh.db.close();
  });
});
