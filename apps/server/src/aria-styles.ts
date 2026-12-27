// React Aria Components (the behaviour of hard widgets such as a date picker, in `@foodcost/ui`) writes two small,
// fixed style blocks into the page: one that sets `touch-action` on everything that can be pressed, and one, on
// iPhones only and only while a pop-up is open, that stops the page behind it from scrolling. The header allows
// exactly those two texts by their SHA-256 hash and stays closed to every other inline style.
// `test/aria-styles.test.ts` works the hashes out again from the library's own files: after an update of the
// library that changes either text, that test fails and says which hashes belong here.
export const ARIA_STYLE_HASHES = [
  "'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o='",
  "'sha256-gYiS/BvZvRcK27JIXTuwhZ3hs2+VJ1X+2gUlE+farlg='",
];
