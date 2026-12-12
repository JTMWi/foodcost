import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackupCodes } from "../src/screens/SignInSettings.tsx";

/* The backup codes of two-step sign-in: copied also on plain http, where the browser has no clipboard, or saved as a file. */
const CODES = ["AAAA-1111", "BBBB-2222", "CCCC-3333"];
const clipboard = (value: unknown) => Object.defineProperty(navigator, "clipboard", { value, configurable: true });

afterEach(() => {
  cleanup();
  clipboard(undefined);
  delete (document as { execCommand?: unknown }).execCommand;
  vi.restoreAllMocks();
});

describe("backup codes", () => {
  it("copies the codes on https and says so", async () => {
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    render(<BackupCodes codes={CODES} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy the codes" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/The codes are copied/);
    expect(writeText).toHaveBeenCalledWith("AAAA-1111\nBBBB-2222\nCCCC-3333");
  });

  it("copies them the old way on plain http, where there is no clipboard", async () => {
    let copied = "";
    document.execCommand = vi.fn(() => {
      copied = document.querySelector("textarea")!.value;
      return true;
    });
    render(<BackupCodes codes={CODES} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy the codes" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/The codes are copied/);
    expect(copied).toBe("AAAA-1111\nBBBB-2222\nCCCC-3333");
  });

  it("selects the codes and says to copy them by hand when the browser won't copy at all", async () => {
    document.execCommand = vi.fn(() => false);
    render(<BackupCodes codes={CODES} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy the codes" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/The codes are selected: copy them yourself, or download them/);
    expect(window.getSelection()!.toString()).toBe("AAAA-1111BBBB-2222CCCC-3333");
  });

  it("saves them as a text file, one code per line", async () => {
    let blob: Blob | null = null;
    URL.createObjectURL = vi.fn((b: Blob) => ((blob = b), "blob:codes"));
    URL.revokeObjectURL = vi.fn();
    let name = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    render(<BackupCodes codes={CODES} />);
    fireEvent.click(screen.getByRole("button", { name: "Download the codes" }));
    expect(name).toMatch(/ backup codes\.txt$/);
    expect(await blob!.text()).toBe("AAAA-1111\nBBBB-2222\nCCCC-3333\n");
    expect(screen.getByRole("status").textContent).toMatch(/saved as a text file/);
  });
});
