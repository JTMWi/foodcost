// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText, downloadText, selectContents } from "../src/copy";

const clipboard = (value: unknown) => Object.defineProperty(navigator, "clipboard", { value, configurable: true });
afterEach(() => {
  clipboard(undefined);
  delete (document as { execCommand?: unknown }).execCommand;
  vi.restoreAllMocks();
});

describe("copyText", () => {
  it("uses the browser's clipboard where there is one (https)", async () => {
    const writeText = vi.fn(async () => {});
    clipboard({ writeText });
    expect(await copyText("one\ntwo")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("one\ntwo");
  });

  it("copies the old way on plain http, where the clipboard is missing, and leaves nothing on the page", async () => {
    let selected = "";
    document.execCommand = vi.fn(() => {
      const box = document.querySelector("textarea")!;
      selected = box.value.slice(box.selectionStart, box.selectionEnd);
      return true;
    });
    expect(await copyText("AAAA-1111\nBBBB-2222")).toBe(true);
    expect(selected).toBe("AAAA-1111\nBBBB-2222");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("tries the old way when the clipboard refuses, and says so when nothing works", async () => {
    clipboard({ writeText: vi.fn(async () => Promise.reject(new Error("not allowed"))) });
    document.execCommand = vi.fn(() => true);
    expect(await copyText("x")).toBe(true);
    document.execCommand = vi.fn(() => false);
    expect(await copyText("x")).toBe(false);
    document.execCommand = vi.fn(() => {
      throw new Error("no");
    });
    expect(await copyText("x")).toBe(false);
    delete (document as { execCommand?: unknown }).execCommand;
    expect(await copyText("x")).toBe(false);
    expect(document.querySelector("textarea")).toBeNull();
  });
});

describe("selectContents and downloadText", () => {
  it("selects what is inside an element", () => {
    document.body.innerHTML = "<ul id='codes'><li>AAAA</li><li>BBBB</li></ul><p>other</p>";
    selectContents(document.getElementById("codes"));
    expect(window.getSelection()!.toString()).toBe("AAAABBBB");
    selectContents(null);
  });

  it("hands the text to the browser as a file with the given name", async () => {
    let blob: Blob | null = null;
    URL.createObjectURL = vi.fn((b: Blob) => ((blob = b), "blob:codes"));
    URL.revokeObjectURL = vi.fn();
    let clicked = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked = `${this.download} ${this.getAttribute("href")}`;
    });
    downloadText("codes.txt", "AAAA\nBBBB\n");
    expect(clicked).toBe("codes.txt blob:codes");
    expect(await blob!.text()).toBe("AAAA\nBBBB\n");
    expect(document.querySelector("a")).toBeNull();
  });
});
