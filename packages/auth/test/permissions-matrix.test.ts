import { describe, expect, it } from "vitest";
import { can, ROLE_NAMES, statements, taskLevel } from "../src/index.ts";

/**
 * Every role against every permission and every task level, recorded (ADR 0027). Roles are becoming data a
 * business can edit; until a business changes one, each built-in role must keep exactly this. A change here is a
 * change of what a person may do: update the snapshot only when that is meant (`vitest run -u`), and say so.
 */
/** The sign-in library's own areas (people, invitations, the business itself); `can()` answers for ours only. */
const LIBRARY = new Set(["organization", "member", "invitation", "team", "ac"]);

describe("permission matrix of the built-in roles", () => {
  it("matches the recorded table", () => {
    const lines: string[] = [];
    for (const role of ROLE_NAMES) {
      const on: string[] = [];
      for (const [resource, actions] of Object.entries(statements))
        for (const action of actions)
          if (!LIBRARY.has(resource) && can(role, resource as never, action as never)) on.push(`${resource}.${action}`);
      lines.push(`${role} [task level ${taskLevel(role)}]: ${on.join(" ")}`);
    }
    expect(lines.join("\n")).toMatchSnapshot();
  });
});
