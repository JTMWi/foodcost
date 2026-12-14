/**
 * What an uploaded menu, poster or notice may be (ADR 0029, phase 5). Every figure is a limit on something that is read or unpacked
 * from outside, so each has a number: file size, pages, pixels, and a total per business.
 */
export const PICTURE_MAX_BYTES = 5 * 1024 * 1024;
export const PDF_MAX_BYTES = 20 * 1024 * 1024;
/** Pages of one PDF, and the long edge and size of the picture each becomes (sized for a TV). */
export const PDF_MAX_PAGES = 20;
export const PAGE_LONG_EDGE = 2160;
export const PAGE_MAX_PIXELS = 12_000_000;
/** All slide pictures of one business together. */
export const SLIDES_TOTAL_MAX_BYTES = 200 * 1024 * 1024;
/** Slides on one screen. */
export const SLIDES_MAX_PER_SCREEN = 40;
export const SLIDE_SECONDS_MIN = 5;
export const SLIDE_SECONDS_MAX = 60;

/** The business's logo (ADR 0029, phase 6). */
export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
