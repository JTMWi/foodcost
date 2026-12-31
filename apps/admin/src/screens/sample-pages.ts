/** The Look page's sample pages, named in a hash (`#look/<id>/<page>`) by the Templates gallery; a file of its own so the router needs no screen. */
export type SamplePage = "list" | "form" | "detail" | "kitchen";
export const SAMPLE_PAGES: SamplePage[] = ["list", "form", "detail", "kitchen"];
export const isSamplePage = (v: string | undefined): v is SamplePage => SAMPLE_PAGES.includes(v as SamplePage);
