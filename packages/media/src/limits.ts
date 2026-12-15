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

/** Fonts a business adds by name: files of one family (regular, bold and their italics, two sets of letters), and families per business. */
export const FONT_FILE_MAX_BYTES = 1024 * 1024;
export const FONT_LICENCE_MAX_BYTES = 100 * 1024;
export const ADDED_FONTS_MAX = 20;
