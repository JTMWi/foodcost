import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { clearToasts, Toaster } from "@foodcost/ui";
import { EmailScreen } from "../src/screens/Email.tsx";
import { MailChoice } from "../src/screens/MailChoice.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  clearToasts();
});
const answer = (patch: object = {}) => ({
  hostSet: true,
  enabled: false,
  published: true,
  timeoff: true,
  optedOut: 1,
  queued: 2,
  sentLastWeek: 5,
  failed: [],
  ...patch,
});

describe("the email screen", () => {
  it("shows what waits and was sent, and switches mail on", async () => {
    let state = answer();
    const server = fakeServer({
      "GET /kitchen/mail/settings": () => ({ body: state }),
      "PUT /kitchen/mail/settings": () => {
        state = answer({ enabled: true });
        return { body: { enabled: true, published: true, timeoff: true } };
      },
    });
    render(<EmailScreen go={() => {}} />);
    expect(await screen.findByText("1 person asked for no mail.")).toBeTruthy();
    expect(screen.getByText("2 mails are waiting to be sent.")).toBeTruthy();
    expect(screen.getByText("5 mails were sent in the last 7 days.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Send mail to my staff/));
    await waitFor(() => expect(server.sent("/kitchen/mail/settings").filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(server.sent("/kitchen/mail/settings").find((c) => c.method === "PUT")!.body).toEqual({ enabled: true });
    expect(await screen.findByText("Saved.")).toBeTruthy();
    expect((screen.getByLabelText(/Send mail to my staff/) as HTMLInputElement).checked).toBe(true);
  });

  it("says Saved in a pop-up too, and an error the same way", async () => {
    let fail = false;
    fakeServer({
      "GET /kitchen/mail/settings": { body: answer() },
      "PUT /kitchen/mail/settings": () =>
        fail
          ? { status: 400, body: { error: "Mail can't be switched on now." } }
          : { body: { enabled: true, published: true, timeoff: true } },
    });
    render(
      <>
        <EmailScreen go={() => {}} />
        <Toaster />
      </>,
    );
    fireEvent.click(await screen.findByLabelText(/Send mail to my staff/));
    await waitFor(() => expect(screen.getAllByText("Saved.")).toHaveLength(2));
    fail = true;
    fireEvent.click(screen.getByLabelText(/Send mail to my staff/));
    await waitFor(() => expect(screen.getAllByText("Mail can't be switched on now.")).toHaveLength(2));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("says when the server has no mail host, and keeps mail off", async () => {
    fakeServer({ "GET /kitchen/mail/settings": { body: answer({ hostSet: false }) } });
    render(<EmailScreen go={() => {}} />);
    expect(await screen.findByText(/no mail host yet/)).toBeTruthy();
    expect((screen.getByLabelText(/Send mail to my staff/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Send a test mail to me" })).toBeNull();
  });

  it("lists mail that could not be sent, with the host's words", async () => {
    fakeServer({
      "GET /kitchen/mail/settings": {
        body: answer({
          enabled: true,
          failed: [{ id: "m1", to: "bob@example.com", subject: "Shifty: your roster changed", error: "550 no such user" }],
        }),
      },
    });
    render(<EmailScreen go={() => {}} />);
    expect(await screen.findByText("To bob@example.com: Shifty: your roster changed")).toBeTruthy();
    expect(screen.getByText("The mail host said: 550 no such user")).toBeTruthy();
  });

  it("asks for the password, then sends the test mail, and shows the host's refusal", async () => {
    let refuse = false;
    const server = fakeServer({
      "GET /kitchen/mail/settings": { body: answer({ enabled: true }) },
      "POST /kitchen/confirm-password": { body: {} },
      "POST /kitchen/mail/test": () =>
        refuse
          ? { status: 400, body: { error: "The mail host did not take the test mail: 451 try again later" } }
          : { body: { sentTo: "owner@example.com" } },
    });
    render(<EmailScreen go={() => {}} />);
    const send = await screen.findByRole("button", { name: "Send a test mail to me" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Your password", { exact: true }), { target: { value: "secret pass" } });
    fireEvent.click(send);
    expect(await screen.findByText("A test mail was sent to owner@example.com.")).toBeTruthy();
    expect(server.sent("/kitchen/confirm-password")[0]!.body).toEqual({ password: "secret pass" });
    refuse = true;
    fireEvent.change(screen.getByLabelText("Your password", { exact: true }), { target: { value: "secret pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Send a test mail to me" }));
    expect(await screen.findByText("The mail host did not take the test mail: 451 try again later")).toBeTruthy();
  });
});

describe("a person's choice about mail", () => {
  it("shows nothing while the business has mail off, or for a login that is nobody", async () => {
    fakeServer({ "GET /kitchen/my/mail": { body: { me: { id: "p1" }, serverOn: false, hasEmail: true, optedOut: false } } });
    const first = render(<MailChoice />);
    await waitFor(() => expect(first.container.textContent).toBe(""));
    first.unmount();
    fakeServer({ "GET /kitchen/my/mail": { body: { me: null } } });
    const second = render(<MailChoice />);
    await waitFor(() => expect(second.container.textContent).toBe(""));
  });
  it("lets them stop mail, and back, and asks for an address when there is none", async () => {
    const server = fakeServer({
      "GET /kitchen/my/mail": { body: { me: { id: "p1" }, serverOn: true, hasEmail: true, optedOut: false } },
      "PUT /kitchen/my/mail": { body: {} },
    });
    const first = render(<MailChoice />);
    const box = (await screen.findByLabelText("Mail me when my shifts change or my days off are answered")) as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    await waitFor(() => expect(server.sent("/kitchen/my/mail").filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(server.sent("/kitchen/my/mail").find((c) => c.method === "PUT")!.body).toEqual({ optOut: true });
    await waitFor(() => expect(box.checked).toBe(false));
    first.unmount();
    fakeServer({ "GET /kitchen/my/mail": { body: { me: { id: "p1" }, serverOn: true, hasEmail: false, optedOut: false } } });
    render(<MailChoice />);
    expect(await screen.findByText(/no email address/)).toBeTruthy();
  });
});
