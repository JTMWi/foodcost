/*
 * A starting chart of accounts for a restaurant, in the numbering of the Belgian standard chart (MAR/PCMN: classes 1 to 7;
 * 40 customers, 44 suppliers, 411 and 451 VAT, 55 banks, 60 purchases, 62 pay, 70 sales). It is a starting point,
 * not the whole scheme: the business adds accounts, and the accountant confirms the numbers before the first official
 * filing (the law text was not read by us). Class 4 and 5 amounts are never mixed with classes 6 and 7.
 */
export const ACCOUNT_KINDS = ["asset", "liability", "equity", "income", "expense"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];
export const isAccountKind = (x: unknown): x is AccountKind => typeof x === "string" && (ACCOUNT_KINDS as readonly string[]).includes(x);

/** The kind an account of this number has, from its first digits. Class 4 holds both sides: receivables are assets, the rest debts. */
export function kindOfCode(code: string): AccountKind {
  if (/^1[0-5]/.test(code)) return "equity";
  if (/^1/.test(code)) return "liability";
  if (/^[235]/.test(code)) return "asset";
  if (/^4[01]/.test(code) || /^49[01]/.test(code)) return "asset";
  if (/^4/.test(code)) return "liability";
  if (/^6/.test(code)) return "expense";
  return "income";
}

/** An account number: 3 to 8 digits, the first from 1 to 7. */
export const isAccountCode = (x: unknown): x is string => typeof x === "string" && /^[1-7]\d{2,7}$/.test(x);

export const STARTING_CHART: readonly { code: string; name: string }[] = [
  { code: "100", name: "Capital" },
  { code: "130", name: "Legal reserve" },
  { code: "133", name: "Available reserves" },
  { code: "140", name: "Profit carried forward" },
  { code: "141", name: "Loss carried forward" },
  { code: "174", name: "Other loans" },
  { code: "220", name: "Land" },
  { code: "221", name: "Buildings" },
  { code: "230", name: "Kitchen equipment and machinery" },
  { code: "240", name: "Furniture and fittings" },
  { code: "241", name: "Vehicles" },
  { code: "300", name: "Stock: food and drink" },
  { code: "310", name: "Stock: supplies" },
  { code: "400", name: "Customers" },
  { code: "411", name: "VAT to recover (input VAT)" },
  { code: "412", name: "Taxes and withholding to recover" },
  { code: "440", name: "Suppliers" },
  { code: "450", name: "Taxes payable" },
  { code: "451", name: "VAT payable (output VAT)" },
  { code: "453", name: "Withholding tax payable" },
  { code: "454", name: "Social security payable" },
  { code: "455", name: "Wages payable" },
  { code: "456", name: "Holiday pay payable" },
  { code: "489", name: "Other sundry debts" },
  { code: "490", name: "Charges carried forward" },
  { code: "491", name: "Income earned, not yet received" },
  { code: "492", name: "Charges incurred, not yet paid" },
  { code: "493", name: "Income received in advance" },
  { code: "550", name: "Bank" },
  { code: "570", name: "Cash" },
  { code: "580", name: "Transfers between accounts" },
  { code: "600", name: "Purchases: drinks and goods for resale" },
  { code: "601", name: "Purchases: food and raw materials" },
  { code: "602", name: "Purchases: services and sundry goods" },
  { code: "604", name: "Change in stock" },
  { code: "610", name: "Rent" },
  { code: "611", name: "Maintenance and repairs" },
  { code: "612", name: "Energy, water and supplies" },
  { code: "613", name: "Sundry services and fees" },
  { code: "614", name: "Advertising" },
  { code: "616", name: "Insurance" },
  { code: "620", name: "Wages" },
  { code: "621", name: "Employer's social security" },
  { code: "623", name: "Other staff costs" },
  { code: "630", name: "Depreciation" },
  { code: "640", name: "Taxes on operations" },
  { code: "650", name: "Interest paid" },
  { code: "656", name: "Bank and card charges" },
  { code: "7000", name: "Sales at 21% VAT" },
  { code: "7001", name: "Sales at 12% VAT" },
  { code: "7002", name: "Sales at 6% VAT" },
  { code: "7003", name: "Sales without VAT" },
  { code: "740", name: "Other operating income" },
  { code: "751", name: "Interest received" },
];

export const JOURNAL_KINDS = ["purchase", "sale", "bank", "cash", "misc"] as const;
export type JournalKind = (typeof JOURNAL_KINDS)[number];

/** The journals a business starts with. A journal's code is part of every entry's number, so it is not renamed afterwards. */
export const STARTING_JOURNALS: readonly { code: string; name: string; kind: JournalKind }[] = [
  { code: "PUR", name: "Purchases", kind: "purchase" },
  { code: "SAL", name: "Sales and takings", kind: "sale" },
  { code: "BNK", name: "Bank", kind: "bank" },
  { code: "CSH", name: "Cash", kind: "cash" },
  { code: "MISC", name: "Miscellaneous operations", kind: "misc" },
];
