/*
 * The templates a business can start a look from (plan "Framework for making templates", 31 Dec 2026, first step: the gallery).
 * A template is the arrangement a kind of screen follows; a look picks one and fills in its colours, font, spacing and menu
 * places. Four kinds, because each imposes its own constraints: the back office (a desk window with the sidebar), the screens
 * staff work on (phones and tablets, and the kitchen TV), the screens customers see (a menu on a TV, the ordering page on their
 * own phone) and the till (Foodcost-Till and CheckOut, through the till contract). Keys only: the words live in the back
 * office's locale files, and the sample pages that draw each template in `apps/admin/src/screens/TemplateSamples.tsx`.
 */
export const TEMPLATE_KINDS = ["backOffice", "staff", "customer", "till"] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];

export interface StandardTemplate {
  /** The words' key and the sample page that draws it. */
  id: string;
  kind: TemplateKind;
}

/** The ready-made templates, in the order the gallery shows them. A new template is a line here and a sample page. */
export const STANDARD_TEMPLATES: readonly StandardTemplate[] = [
  { id: "backOffice", kind: "backOffice" },
  { id: "list", kind: "staff" },
  { id: "form", kind: "staff" },
  { id: "detail", kind: "staff" },
  { id: "kitchenDisplay", kind: "staff" },
  { id: "menuTv", kind: "customer" },
  { id: "guestPage", kind: "customer" },
  { id: "waitBoard", kind: "customer" },
  { id: "tillGrid", kind: "till" },
  { id: "tillTicketTop", kind: "till" },
  { id: "tillFocus", kind: "till" },
];

export const templatesOf = (kind: TemplateKind): StandardTemplate[] => STANDARD_TEMPLATES.filter((s) => s.kind === kind);
export const isTemplateKind = (v: string | undefined): v is TemplateKind => TEMPLATE_KINDS.includes(v as TemplateKind);
