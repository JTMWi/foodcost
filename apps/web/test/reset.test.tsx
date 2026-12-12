import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Reset } from "../src/screens/Reset.tsx";
import { fakeServer } from "./server.ts";

/* Choosing a new password from a reset link. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save new password" }));

describe("reset link page", () => {
  it("checks the two boxes before sending anything", () => {
    const server = fakeServer({});
    render(<Reset token="tok" />);
    save();
    expect(screen.getByText("Type a new password.")).toBeTruthy();
    type("New password", "short");
    save();
    expect(screen.getByText("Use at least 12 characters. You have 5 so far.")).toBeTruthy();
    type("New password", "a long enough password");
    type("New password again", "a long enough passwerd");
    save();
    expect(screen.getByText("The two passwords differ. Type the same one twice.")).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it("sends the token and the new password, then points to sign in", async () => {
    const server = fakeServer({ "POST /auth/reset-password": { body: { status: true } } });
    render(<Reset token="tok-123" />);
    type("New password", "a long enough password");
    type("New password again", "a long enough password");
    save();
    expect(await screen.findByRole("heading", { name: "Password changed" })).toBeTruthy();
    expect(server.sent("/auth/reset-password")[0]!.body).toEqual({ token: "tok-123", newPassword: "a long enough password" });
    expect(screen.getByRole("button", { name: "Go to sign in" })).toBeTruthy();
  });

  it("says plainly when the link was used or has run out", async () => {
    fakeServer({ "POST /auth/reset-password": { status: 400, body: { message: "Invalid token", code: "INVALID_TOKEN" } } });
    render(<Reset token="old" />);
    type("New password", "a long enough password");
    type("New password again", "a long enough password");
    save();
    expect(await screen.findByText(/has been used already or has run out/)).toBeTruthy();
  });
});
