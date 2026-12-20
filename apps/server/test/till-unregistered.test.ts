import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey } from "@foodcost/db";
import { CONTRACT_VERSION, problems, tillClient, tillSettingsSchema, type TillSettings } from "@foodcost/till-contract";
import { BASE, install, PASSWORD, type Install } from "./shift-install.ts";

/*
 * A till hub that says it is not a registered cash register (till contract 0.10.0): enrolled like any hub, but the site's fiscal
 * mode stays as it was, the settings it reads say `registered: false`, and it is never sent national numbers.
 */
let both: Install;
let site = "";
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (path: string, method = "GET", body?: unknown, token: string | null = null) => {
  const text = body === undefined ? undefined : JSON.stringify(body);
  return both.app.request(`${BASE}/api/till/v1${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(text === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) }),
    },
    ...(text === undefined ? {} : { body: text }),
  });
};
const fiscalMode = async () =>
  (await both.db.kysely.selectFrom("sites").select("fiscal_mode").where("id", "=", site).executeTakeFirstOrThrow()).fiscal_mode;

beforeAll(async () => {
  both = await install(undefined, undefined, sealerFromKey(Buffer.alloc(32, 7).toString("base64")));
  site = (await json<{ id: string }[]>(await both.call("/sites", both.owner)))[0]!.id;
}, 60_000);
afterAll(async () => both.db.close());

describe("a hub that is not a registered cash register", () => {
  it("is enrolled without turning the site into an own-till site, and reads settings that say so", async () => {
    expect(await fiscalMode()).toBe("none");
    const pair = await json<{ code: string; secret: string }>(await call("/pair", "POST", { registered: false }));
    const made = await both.call("/tills", both.owner, "POST", { code: pair.code, siteId: site, name: "Counter" });
    expect(made.status, await made.clone().text()).toBe(201);
    expect(await fiscalMode()).toBe("none");
    const got = await json<{ state: string; token: string }>(await call("/pair/poll", "POST", { secret: pair.secret }));
    expect(got.state).toBe("paired");

    const settings = await json<TillSettings>(await call("/site", "GET", undefined, got.token));
    expect(problems(tillSettingsSchema, settings)).toEqual([]);
    expect(settings).toMatchObject({ contract: CONTRACT_VERSION, registered: false });
    // The client's own call is the same one.
    expect(
      (await tillClient(BASE, async (url, init) => await both.app.request(url, init as RequestInit)).pair({ registered: false })).code,
    ).toMatch(/^[A-Z2-9]{6}$/);
    const list = (await json(await both.call("/tills", both.owner))).tills;
    expect(list).toMatchObject([{ name: "Counter", registered: false, nationalNumbers: false }]);
  });

  it("is never sent national numbers, however they are switched", async () => {
    const hubRow = (await json(await both.call("/tills", both.owner))).tills[0] as { id: string };
    expect((await both.call("/confirm-password", both.owner, "POST", { password: PASSWORD })).status).toBe(200);
    const on = await both.call(`/tills/${hubRow.id}/national-numbers`, both.owner, "PUT", { send: true });
    expect(on.status).toBe(400);
    expect((await json(on)).error).toMatch(/not a registered cash register/);
  });

  it("is refused at a site that was set up for a registered till, and a hub that says nothing is registered as before", async () => {
    const made = await both.call("/sites", both.owner, "POST", { name: "Second" });
    expect(made.status, await made.clone().text()).toBeLessThan(300);
    const second = (await json(made)) as { id: string };
    expect(second.id).toBeTruthy();
    await both.db.kysely.updateTable("sites").set({ fiscal_mode: "own_till" }).where("id", "=", second.id).execute();
    const pair = await json<{ code: string }>(await call("/pair", "POST", { registered: false }));
    const refused = await both.call("/tills", both.owner, "POST", { code: pair.code, siteId: second.id, name: "Other" });
    expect(refused.status).toBe(400);
    expect((await json(refused)).error).toMatch(/set up for a registered till/);
    const plain = await json<{ code: string }>(await call("/pair", "POST"));
    const ok = await both.call("/tills", both.owner, "POST", { code: plain.code, siteId: second.id, name: "Registered" });
    expect(ok.status, await ok.clone().text()).toBe(201);
  });
});
