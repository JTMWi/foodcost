import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { dataFolderProblem } from "../src/data-folder.ts";

/* The check that runs before the database is opened: a data folder the server can't write gets a plain message. */
const dir = mkdtempSync(join(tmpdir(), "fc-data-"));
afterAll(() => {
  chmodSync(join(dir, "locked"), 0o700);
  rmSync(dir, { recursive: true, force: true });
});

describe("the data folder at start", () => {
  it("is fine when it can be written, makes it when it isn't there, and leaves nothing behind", () => {
    const fresh = join(dir, "new", "data");
    expect(dataFolderProblem(fresh)).toBeNull();
    expect(existsSync(fresh)).toBe(true);
    expect(readdirSync(fresh)).toEqual([]);
  });

  it("says who can't write where, and how to fix it", () => {
    const locked = join(dir, "locked");
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    const problem = dataFolderProblem(locked);
    // Root writes anywhere, so there is nothing to refuse when the tests run as root.
    if (process.getuid?.() === 0) return expect(problem).toBeNull();
    expect(problem).toContain(`The data folder ${locked} can't be written by the server (user ${process.getuid!()})`);
    expect(problem).toContain(`sudo chown -R ${process.getuid!()}:${process.getgid!()} ./data`);
    expect(problem).toContain("EACCES");
  });

  it("says so when the folder's place is taken by a file", () => {
    const problem = dataFolderProblem(join(import.meta.filename, "data"));
    expect(problem).toContain("can't be written by the server");
  });
});
