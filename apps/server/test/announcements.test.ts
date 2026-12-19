import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appOfPath } from "../src/app-routes.ts";
import { BASE, install, type Install } from "./shift-install.ts";

/* Announcements over the routes: a planner for everyone writes, everyone reads, nobody answers. */
let alone: Install;
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  alone = await install("shifts");
}, 60_000);
afterAll(async () => alone.db.close());

describe("the announcement routes", () => {
  it("belong to shift planning", () => {
    for (const p of ["/announcements", "/announcements/x", "/my/announcements"]) expect(appOfPath(p), p).toBe("shifts");
  });

  it("let a planner for everyone write one, everyone read it, and only such a planner take it away", async () => {
    const { call, owner, manager, cook, chef, viewer } = alone;
    // A cook and a viewer do not write the roster; a chef does, but plans for nobody until an owner says for whom.
    for (const who of [cook, viewer]) expect((await call("/announcements", who, "POST", { text: "Hello" })).status).toBe(403);
    const chefTry = await call("/announcements", chef, "POST", { text: "Hello" });
    expect(chefTry.status).toBe(403);
    expect((await json(chefTry)).error).toBe("Only someone who plans for everyone can do this.");
    expect((await call("/announcements", cook)).status).toBe(403);
    expect((await json(await call("/announcements", chef))).canWrite).toBe(false);

    const empty = await call("/announcements", manager, "POST", { text: " " });
    expect(empty.status).toBe(400);
    expect(await json(empty)).toMatchObject({ error: "Write what you want to tell everyone.", field: "text" });

    const made = await call("/announcements", manager, "POST", { text: "The terrace opens on Friday.", until: null });
    expect(made.status).toBe(201);
    const { announcement } = await json<{ announcement: { id: string; text: string; until: string | null; byName: string } }>(made);
    expect(announcement.text).toBe("The terrace opens on Friday.");
    expect(announcement.until).toBeNull();
    expect(announcement.byName).not.toBe("");

    for (const who of [owner, cook, chef, viewer]) {
      const mine = await json<{ announcements: { id: string; text: string }[] }>(await call("/my/announcements", who));
      expect(mine.announcements.map((x) => x.text)).toEqual(["The terrace opens on Friday."]);
    }
    expect(await json(await call("/announcements", owner))).toMatchObject({ canWrite: true, announcements: [{ id: announcement.id }] });

    expect((await call(`/announcements/${announcement.id}`, cook, "DELETE")).status).toBe(403);
    expect((await call(`/announcements/${announcement.id}`, chef, "DELETE")).status).toBe(403);
    expect((await call(`/announcements/${announcement.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/announcements/${announcement.id}`, owner, "DELETE")).status).toBe(404);
    expect((await json(await call("/my/announcements", cook))).announcements).toEqual([]);
    // One way: there is nothing to send back.
    expect((await alone.app.request(`${BASE}/my/announcements`, { method: "POST" })).status).not.toBe(200);
  });

  it("lets someone who writes the roster but not for everyone tell their own team, and only theirs", async () => {
    const { call, owner, chef, cook, userIds } = alone;
    const make = async (name: string, userId?: string) =>
      (await json<{ id: string }>(await call("/people", owner, "POST", { name, ...(userId ? { userId } : {}) }))).id;
    const lead = await make("Lead", userIds.chef);
    const crew = await make("Crew", userIds.cook);
    // Nobody reports to the chef yet: no team to tell, and no announcement for everyone.
    expect((await json(await call("/announcements", chef))).canTeam).toBe(false);
    const alone1 = await call("/announcements", chef, "POST", { text: "Hi", audience: "team" });
    expect(alone1.status).toBe(400);
    expect((await call("/announcements", chef, "POST", { text: "Hi", audience: "everyone" })).status).toBe(403);
    await call(`/people/${crew}/managers`, owner, "PUT", { main: lead });
    expect(await json(await call("/announcements", chef))).toMatchObject({ canWrite: false, canTeam: true });
    const made = await call("/announcements", chef, "POST", { text: "Prep list changed.", audience: "team", until: null });
    expect(made.status).toBe(201);
    const id = (await json<{ announcement: { id: string; team: boolean } }>(made)).announcement.id;
    // The team and the writer read it; others do not.
    expect((await json(await call("/my/announcements", cook))).announcements.map((x: { text: string }) => x.text)).toEqual([
      "Prep list changed.",
    ]);
    expect((await json(await call("/my/announcements", chef))).announcements.map((x: { text: string }) => x.text)).toEqual([
      "Prep list changed.",
    ]);
    expect((await json(await call("/my/announcements", owner))).announcements).toEqual([]);
    // Only the writer, or a planner for everyone, takes it away.
    expect((await call(`/announcements/${id}`, cook, "DELETE")).status).toBe(403);
    expect((await call(`/announcements/${id}`, chef, "DELETE")).status).toBe(200);
  });
});
