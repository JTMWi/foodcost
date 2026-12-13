import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import { recognizeText, stopOcr } from "../src/index.ts";

afterAll(() => stopOcr());

// A cut-off picture used to make Tesseract throw outside every promise, which stopped the whole server.
it("a damaged picture is an error for that picture, and the next picture still reads", async () => {
  const whole = readFileSync(new URL("./fixtures/invoice.png", import.meta.url));
  await expect(recognizeText(whole.subarray(0, Math.floor(whole.length / 2)))).rejects.toThrow(/couldn't read the picture/);
  expect((await recognizeText(whole)).length).toBeGreaterThan(20);
}, 60_000);
