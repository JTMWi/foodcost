import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmPassword, setPasswordAsker } from "../src/api.ts";
import { fakeServer } from "./server.ts";

/* A login with no password confirms with a fresh Google sign-in instead of a typed password (ADR 0048). */
afterEach(() => {
  setPasswordAsker(null);
  vi.unstubAllGlobals();
});

describe("password again without a password", () => {
  it("asks for the password as before when the server says nothing special", async () => {
    const server = fakeServer({
      "GET /kitchen/confirm-password": { body: { recent: false, method: "password", provider: null, fresh: false } },
      "POST /kitchen/confirm-password": {},
    });
    setPasswordAsker(async () => "my password");
    expect(await confirmPassword()).toBe(true);
    expect(server.sent("/kitchen/confirm-password").at(-1)!.body).toEqual({ password: "my password" });
  });

  it("confirms with a sign-in made a minute ago, with nothing typed", async () => {
    const asked = vi.fn(async () => "never");
    setPasswordAsker(asked);
    const server = fakeServer({
      "GET /kitchen/confirm-password": { body: { recent: false, method: "provider", provider: "google", fresh: true } },
      "POST /kitchen/confirm-password": {},
    });
    expect(await confirmPassword()).toBe(true);
    expect(asked).not.toHaveBeenCalled();
    expect(server.sent("/kitchen/confirm-password").at(-1)!.body).toEqual({ provider: true });
  });

  it("hands an older sign-in to the dialog, which sends the person to Google again", async () => {
    const how = { method: "provider", provider: "google", fresh: false };
    fakeServer({ "GET /kitchen/confirm-password": { body: { recent: false, ...how } } });
    setPasswordAsker(async (_problem, asked) => {
      expect(asked).toMatchObject(how);
      return null;
    });
    expect(await confirmPassword()).toBe(false);
  });
});
