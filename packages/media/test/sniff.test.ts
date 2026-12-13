import { describe, expect, it } from "vitest";
import { sniffPicture } from "../src/index.ts";

/* The type of an upload is read from its bytes, never from its name. */
const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(20).fill(0)]);
const text = (s: string) => new TextEncoder().encode(s.padEnd(30, " "));

describe("what a file is", () => {
  it("knows PNG, JPEG, WebP and PDF by their first bytes", () => {
    expect(sniffPicture(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffPicture(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffPicture(text("RIFF....WEBPVP8 "))).toBe("image/webp");
    expect(sniffPicture(text("%PDF-1.7\n"))).toBe("application/pdf");
  });
  it("refuses a page of HTML or an SVG whatever it is called, and anything too short", () => {
    expect(sniffPicture(text("<html><body>hello</body></html>"))).toBeNull();
    expect(sniffPicture(text('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffPicture(bytes())).toBeNull();
    expect(sniffPicture(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
});
