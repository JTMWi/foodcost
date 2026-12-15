import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NotifyKinds } from "../src/screens/NotifyKinds.tsx";
import { fakeServer } from "./server.ts";

/* What a person wants to hear about, per kind, on the phone and by mail (ADR 0033, phase 1). */
const all = { published: true, timeoff: true, swap: true };
/** What the server offers someone who plans nothing, in a business with tasks. */
const offered = { push: ["published", "timeoff", "swap", "task"], mail: ["published", "timeoff", "swap"] };
afterEach(cleanup);

describe("the kinds a person is told about", () => {
  it("shows one box per kind for the phone and sends only the box that was tapped", async () => {
    let choices = { push: { ...all, asks: true, task: true }, mail: { ...all, swap: false } };
    const server = fakeServer({
      "GET /kitchen/push/choices": () => ({ body: { choices, offered } }),
      "PUT /kitchen/push/choices": (call) => {
        const sent = call.body as { push?: Partial<typeof all>; mail?: Partial<typeof all> };
        choices = { push: { ...choices.push, ...sent.push }, mail: { ...choices.mail, ...sent.mail } };
        return { body: { choices, offered } };
      },
    });
    render(<NotifyKinds channel="push" />);
    const swaps = (await screen.findByLabelText("Shift swaps I am part of")) as HTMLInputElement;
    expect(screen.getByRole("group", { name: "Notify me about" })).toBeTruthy();
    // The phone's boxes are all on: the mail choice for swaps (off) is not this card's.
    expect(swaps.checked).toBe(true);
    fireEvent.click(screen.getByLabelText("The answer to my days off"));
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect(server.sent("/kitchen/push/choices").find((c) => c.method === "PUT")!.body).toEqual({ push: { timeoff: false } });
    expect((screen.getByLabelText("The answer to my days off") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("Changes to my shifts") as HTMLInputElement).checked).toBe(true);
    // Only the kinds the server offers this person: a task given, and not what planners are asked.
    expect((screen.getByLabelText("A task given to me") as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByLabelText(/Requests that wait for my answer/)).toBeNull();
  });

  it("offers a planner the requests that wait for an answer, on the phone only", async () => {
    const forPlanner = { push: ["published", "timeoff", "swap", "asks"], mail: ["published", "timeoff", "swap"] };
    const choices = { push: { ...all, asks: false, task: true }, mail: all };
    fakeServer({ "GET /kitchen/push/choices": { body: { choices, offered: forPlanner } } });
    const { unmount } = render(<NotifyKinds channel="push" />);
    const asks = (await screen.findByLabelText("Requests that wait for my answer (days off, open shifts, swaps)")) as HTMLInputElement;
    expect(asks.checked).toBe(false);
    expect(screen.queryByLabelText("A task given to me")).toBeNull();
    unmount();
    render(<NotifyKinds channel="mail" />);
    await screen.findByLabelText("Shift swaps I am part of");
    expect(screen.queryByLabelText(/Requests that wait for my answer/)).toBeNull();
  });

  it("shows the mail choices on the mail card, and leaves a box as it was when saving fails", async () => {
    const server = fakeServer({
      "GET /kitchen/push/choices": { body: { choices: { push: all, mail: { ...all, swap: false } }, offered } },
      "PUT /kitchen/push/choices": { status: 500, body: { error: "no" } },
    });
    render(<NotifyKinds channel="mail" />);
    const swaps = (await screen.findByLabelText("Shift swaps I am part of")) as HTMLInputElement;
    expect(screen.getByRole("group", { name: "Mail me about" })).toBeTruthy();
    expect(swaps.checked).toBe(false);
    fireEvent.click(swaps);
    expect(await screen.findByText("That could not be saved. Check the connection and try again.")).toBeTruthy();
    expect(server.sent("/kitchen/push/choices").find((c) => c.method === "PUT")!.body).toEqual({ mail: { swap: true } });
    expect(swaps.checked).toBe(false);
  });

  it("shows nothing when the choices can't be read", async () => {
    const server = fakeServer({});
    const { container } = render(<NotifyKinds channel="push" />);
    await waitFor(() => expect(server.sent("/kitchen/push/choices")).toHaveLength(1));
    expect(container.textContent).toBe("");
  });
});
