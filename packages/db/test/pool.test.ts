import { describe, expect, it, vi } from "vitest";
import pg from "pg";
import { connect, watchPool } from "../src/index.ts";

describe("PostgreSQL pool errors", () => {
  it("a lost idle connection is logged and does not stop the process", () => {
    const pool = new pg.Pool({ connectionString: "postgres://user:secret@127.0.0.1:1/none" });
    // Without a listener, the pool's "error" event throws (an uncaught exception in a running server).
    expect(() => pool.emit("error", new Error("boom"))).toThrow("boom");
    const lines: string[] = [];
    watchPool(pool, (line) => lines.push(line));
    expect(() => pool.emit("error", new Error("terminating connection"))).not.toThrow();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("terminating connection");
    expect(lines[0]).not.toContain("secret");
  });

  it("connect() puts the listener on the pool it makes", async () => {
    const on = vi.spyOn(pg.Pool.prototype, "on");
    const db = connect({ kind: "postgres", url: "postgres://user:secret@127.0.0.1:1/none" });
    await db.close();
    expect(on.mock.calls.map((c) => c[0])).toContain("error");
    on.mockRestore();
  });
});
