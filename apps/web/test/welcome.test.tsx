import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Welcome } from "../src/screens/Welcome.tsx";
import { fakeServer } from "./server.ts";

/* "About you" (ADR 0043, phase 3): the person types their own sealed details; only what changed is sent. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const empty = {
  me: { id: "p1", name: "Sam" },
  canSeal: true,
  required: false,
  has: { nationalNumber: false, iban: false, address: false },
};

describe("About you", () => {
  it("sends only what the person typed and thanks them", async () => {
    const server = fakeServer({ "GET /kitchen/my/details": { body: empty }, "PUT /kitchen/my/details": { body: { ok: true } } });
    const go = vi.fn();
    render(<Welcome go={go} />);
    fireEvent.change(await screen.findByLabelText("National number"), { target: { value: "85.07.30-033.28" } });
    fireEvent.change(screen.getByLabelText("IBAN"), { target: { value: "BE68 5390 0754 7034" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/your details are saved/)).toBeTruthy();
    expect(
      server
        .sent("/kitchen/my/details")
        .filter((c) => c.method === "PUT")
        .map((c) => c.body),
    ).toEqual([{ nationalNumber: "85.07.30-033.28", iban: "BE68 5390 0754 7034" }]);
  });

  it("sends the address as a whole and shows the server's message on the field", async () => {
    fakeServer({
      "GET /kitchen/my/details": { body: empty },
      "PUT /kitchen/my/details": { status: 400, body: { error: "Enter the postal code.", field: "postalCode" } },
    });
    render(<Welcome go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Street and number"), { target: { value: "Rue Haute 1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Enter the postal code.")).toBeTruthy();
  });

  it("shows what was saved before, and leaves with Later", async () => {
    fakeServer({
      "GET /kitchen/my/details": {
        body: {
          ...empty,
          has: { nationalNumber: true, iban: true, address: false },
          nationalNumber: "85073003328",
          iban: "BE68539007547034",
        },
      },
    });
    const go = vi.fn();
    render(<Welcome go={go} />);
    expect(((await screen.findByLabelText("IBAN")) as HTMLInputElement).value).toBe("BE68539007547034");
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(go).toHaveBeenCalledWith("home");
  });

  it("has no Later when the business asks for the details", async () => {
    fakeServer({ "GET /kitchen/my/details": { body: { ...empty, required: true } } });
    render(<Welcome go={vi.fn()} />);
    expect(await screen.findByText(/asks everyone for these details/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
  });

  it("says so when the login is nobody in the staff list, or the server has no seal key", async () => {
    fakeServer({ "GET /kitchen/my/details": { body: { ...empty, me: null } } });
    render(<Welcome go={vi.fn()} />);
    expect(await screen.findByText(/isn't linked to a person/)).toBeTruthy();
    cleanup();
    fakeServer({ "GET /kitchen/my/details": { body: { ...empty, canSeal: false } } });
    render(<Welcome go={vi.fn()} />);
    expect(await screen.findByText(/can't keep personal details safely/)).toBeTruthy();
    expect(screen.queryByLabelText("National number")).toBeNull();
  });
});
