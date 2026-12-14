import { describe, expect, it } from "vitest";
import { UNITS } from "@foodcost/costing";
import { UNIT_NAMES } from "@foodcost/db";

describe("units the database accepts", () => {
  it("are exactly the units the costing rules know", () => {
    // The database rules (migration 0050) were made from UNIT_NAMES. A unit added to UNITS needs a new migration
    // that makes the rules again from the longer list, and its name added to UNIT_NAMES.
    expect([...UNIT_NAMES].sort()).toEqual(Object.keys(UNITS).sort());
  });
});
