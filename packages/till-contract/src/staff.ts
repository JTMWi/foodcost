import type { Schema } from "./check.ts";

/**
 * The people who may work on the till, as Foodcost knows them. A registered till must name the person behind every ticket by their
 * national number, so that number can be in here, but only when the business allowed this till to receive it; otherwise it is null
 * and the till asks for it itself. A till keeps the number sealed and never shows it whole.
 */
export interface TillStaff {
  staff: TillStaffMember[];
}
export interface TillStaffMember {
  /** Foodcost's id of the person; sales and clock events name it. */
  staffId: string;
  /** The name colleagues know them by. */
  name: string;
  /** 11 digits; null: not filled in, or this till may not receive national numbers. */
  nationalNumber: string | null;
  /**
   * Optional (0.6.0). True for someone Foodcost trusts with the till's manager places: the Training switch, Kas, Reports and the
   * Z report. Foodcost decides it from what their login may do (the device switch), never from a role name. Absent from an older
   * server: the till then treats nobody as a manager.
   */
  manager?: boolean;
}

export const tillStaffSchema: Schema = {
  $id: "https://github.com/JTMWi/foodcost/till-contract/till-staff.json",
  title: "TillStaff",
  type: "object",
  additionalProperties: false,
  required: ["staff"],
  properties: {
    staff: {
      type: "array",
      maxItems: 2000,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["staffId", "name", "nationalNumber"],
        properties: {
          staffId: { type: "string", minLength: 1, maxLength: 64 },
          name: { type: "string", minLength: 1, maxLength: 200 },
          nationalNumber: { type: ["string", "null"], pattern: "^\\d{11}$" },
          manager: { type: "boolean" },
        },
      },
    },
  },
};
