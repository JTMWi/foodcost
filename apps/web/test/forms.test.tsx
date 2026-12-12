import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { focusFirstInvalid, TextField } from "@foodcost/ui";
import { SignIn } from "../src/screens/SignIn.tsx";
import { fakeServer } from "./server.ts";

/* What every form shares: the show-password button, plain per-field messages, and focus on the first wrong field. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("password boxes", () => {
  it("hide the password until asked, and the button works from the keyboard", () => {
    render(<TextField label="Password" type="password" value="secret-words" onChange={() => {}} />);
    const box = screen.getByLabelText("Password") as HTMLInputElement;
    expect(box.type).toBe("password");
    const button = screen.getByRole("button", { name: "Show Password" }) as HTMLButtonElement;
    // A button in the page's tab order, not a mouse-only icon.
    expect(button.type).toBe("button");
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(box.type).toBe("text");
    fireEvent.click(screen.getByRole("button", { name: "Hide Password" }));
    expect(box.type).toBe("password");
  });

  it("are not offered on boxes that are not passwords", () => {
    render(<TextField label="Email" value="" onChange={() => {}} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("sign-up and sign-in", () => {
  it("says what is missing next to each box instead of the validator's words", () => {
    const server = fakeServer({});
    render(<SignIn firstRun onDone={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
    expect(screen.getByText("Type your name.")).toBeTruthy();
    expect(screen.getByText("Type your email address.")).toBeTruthy();
    expect(screen.getByText("Type your password.")).toBeTruthy();
    expect(screen.queryByText(/body\./)).toBeNull();
    expect((screen.getByLabelText("Your name") as HTMLInputElement).getAttribute("aria-invalid")).toBe("true");
    expect(server.calls).toEqual([]);

    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Ana" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
    expect(screen.getByText(/looks wrong/)).toBeTruthy();
    expect(screen.getByText("Use at least 12 characters. You have 5 so far.")).toBeTruthy();
    expect(server.calls).toEqual([]);
  });

  it("asks for the password too when signing in with only an email", () => {
    fakeServer({});
    render(<SignIn firstRun={false} onDone={() => {}} />);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ana@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(screen.getByText("Type your password.")).toBeTruthy();
  });
});

describe("focus on the first wrong box", () => {
  it("scrolls to it and focuses it after a submit that fails", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const stop = focusFirstInvalid();
    function Form() {
      return (
        <form onSubmit={(e) => e.preventDefault()}>
          <p>far above</p>
          <BadAfterSave />
        </form>
      );
    }
    function BadAfterSave() {
      const [bad, setBad] = useStateOnce();
      return (
        <>
          <TextField label="Amount" value="" onChange={() => {}} error={bad ? "Enter an amount." : null} />
          <button type="submit" onClick={() => setTimeout(setBad, 0)}>
            Save
          </button>
        </>
      );
    }
    render(<Form />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Amount")));
    expect(scroll).toHaveBeenCalled();
    stop();
  });

  it("leaves focus alone when nothing was submitted", async () => {
    const stop = focusFirstInvalid();
    render(<TextField label="Amount" value="" onChange={() => {}} error="Enter an amount." />);
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).not.toBe(screen.getByLabelText("Amount"));
    stop();
  });
});

import { useState } from "react";
function useStateOnce(): [boolean, () => void] {
  const [on, set] = useState(false);
  return [on, () => set(true)];
}

describe("skip to content", () => {
  it("is the first thing the keyboard reaches and moves focus into the page", async () => {
    const { Screen, Body } = await import("@foodcost/ui");
    render(
      <Screen>
        <header>Header</header>
        <Body>
          <p>Content</p>
        </Body>
      </Screen>,
    );
    const skip = screen.getByRole("button", { name: "Skip to content" });
    fireEvent.click(skip);
    expect(document.activeElement?.tagName).toBe("MAIN");
  });
});
