import { describe, expect, it } from "vitest";
import type { Context } from "hono";
import { parseTrustedProxies, proxyWatcher } from "../src/client-ip.ts";
import { appVersion } from "../src/version.ts";

const request = (headers: Record<string, string>) => ({ req: { header: (n: string) => headers[n.toLowerCase()] } }) as unknown as Context;

describe("which update this is", () => {
  it("reads the version from the package and the build from the image, short", () => {
    expect(appVersion({ BUILD_SHA: "5c444bf62b731acaae1ca70d6be97ee35d5bd7d6" })).toMatchObject({ build: "5c444bf" });
    expect(appVersion({}).build).toBeNull();
    expect(appVersion({}).version).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe("a proxy that is not trusted", () => {
  it("says so once, the first time a request carries proxy headers, and never when proxies are set", () => {
    const said: string[] = [];
    const watch = proxyWatcher(null, (m) => said.push(m));
    watch(request({}));
    expect(said).toEqual([]);
    watch(request({ "x-forwarded-for": "203.0.113.5" }));
    watch(request({ "x-forwarded-for": "203.0.113.6" }));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/TRUSTED_PROXIES is not set/);

    const quiet: string[] = [];
    proxyWatcher(parseTrustedProxies("10.0.0.0/8"), (m) => quiet.push(m))(request({ "x-forwarded-for": "203.0.113.5" }));
    expect(quiet).toEqual([]);
  });
});
